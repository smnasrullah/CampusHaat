"""Six-digit codes mailed to the account's address. Built, but OFF until VERIFICATION_METHODS lists `email_otp`.

- 6 digits from `secrets`; only an HMAC of (purpose, row id, code) is stored, compared in constant time.
- Single use, EMAIL_OTP_TTL_SECONDS (10 min), EMAIL_OTP_MAX_ATTEMPTS (5) guesses then the code is destroyed.
  The attempt counter is one conditional UPDATE, so parallel guesses cannot get more tries.
- Bound to purpose AND subject (user or pending sign-up, and the blind index of the address).
- Resend cooldown per subject+purpose, and EMAIL_OTP_SENDS_PER_HOUR per subject AND per IP. These are always on
  (they do not follow RATE_LIMIT_ENABLED), and they are keyed on the blind index of the address, so an unknown
  address is limited exactly like a known one: a 429 says nothing about whether an account exists.
- The code goes only into the mail body (and the memory test outbox). It is never logged.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta

from fastapi import BackgroundTasks
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, not_found, too_many
from app.core.kv import get_kv
from app.core.messaging import send_email
from app.core.security import decrypt_str, new_otp, otp_hash, same
from app.models import EmailOtp, User, UserVerificationMethod
from app.models.base import utcnow
from app.services import templates
from app.services.verification.base import Purpose, Subject


def _now() -> datetime:  # the clock expiry is checked against (tests move it)
    return utcnow()


def _hash(purpose: str, row_id: uuid.UUID, code: str) -> str:
    return otp_hash(f"email:{purpose}", str(row_id), code)


def _owner(subject: Subject):
    """WHERE clause selecting the subject's rows, or None for an unknown subject (it has none)."""
    if subject.user is not None:
        return EmailOtp.user_id == subject.user.id
    if subject.pending is not None:
        return EmailOtp.pending_registration_id == subject.pending.id
    return None


class EmailOtpMethod:
    key = "email_otp"

    def is_enabled(self) -> bool:
        return self.key in get_settings().enabled_methods

    def _require_enabled(self) -> None:
        if not self.is_enabled():
            raise not_found("method_disabled")

    async def is_enrolled(self, db: AsyncSession, user: User) -> bool:
        row = (
            await db.execute(select(UserVerificationMethod.disabled_at).where(UserVerificationMethod.user_id == user.id, UserVerificationMethod.method == self.key))
        ).first()
        return row is not None and row.disabled_at is None

    async def begin(self, db: AsyncSession, subject: Subject, purpose: Purpose, *, ip_key: str, bg: BackgroundTasks) -> dict:
        self._require_enabled()
        if not subject.subject_idx:
            raise ValueError("Subject.subject_idx is required: every limit is keyed on it")
        s, kv = get_settings(), get_kv()
        purpose = Purpose(purpose)
        cd_key = f"eotp-cd:{subject.subject_idx}:{purpose}"
        if not await kv.set_nx(cd_key, "1", s.email_otp_resend_cooldown):
            raise too_many("otp_cooldown", retry_after=await kv.ttl(cd_key))
        # both counters always move (no short-circuit): per address and per IP
        sub_ok, sub_retry = await kv.hit(f"eotp-sub:{subject.subject_idx}", s.email_otp_sends_per_hour, 3600)
        ip_ok, ip_retry = await kv.hit(f"eotp-ip:{ip_key}", s.email_otp_sends_per_hour, 3600)
        if not (sub_ok and ip_ok):
            raise too_many("otp_send_limit", retry_after=max(sub_retry, ip_retry))
        out = {"resend_after": s.email_otp_resend_cooldown}
        owner = _owner(subject)
        if owner is None:  # unknown address: same limits as above, but nothing stored and nothing sent
            return out

        now = _now()
        # a new code kills every older live code of this subject + purpose
        await db.execute(
            update(EmailOtp)
            .where(owner, EmailOtp.purpose == purpose.value, EmailOtp.consumed_at.is_(None))
            .values(consumed_at=now)
            .execution_options(synchronize_session=False)
        )
        code, row_id = new_otp(), uuid.uuid4()
        db.add(
            EmailOtp(
                id=row_id,
                user_id=subject.user.id if subject.user is not None else None,
                pending_registration_id=subject.pending.id if subject.user is None and subject.pending is not None else None,
                subject_idx=subject.subject_idx,
                purpose=purpose.value,
                code_hash=_hash(purpose.value, row_id, code),
                expires_at=now + timedelta(seconds=s.email_otp_ttl_seconds),
                attempts=0,
                created_at=now,
                ip=ip_key[:64] or None,
            )
        )
        await db.flush()

        if subject.user is not None:
            lang = subject.user.profile.language if subject.user.profile else "bn"
            to = subject.email or decrypt_str(subject.user.email_enc)
        else:
            lang = subject.pending.language or "bn"  # type: ignore[union-attr]
            to = subject.email or decrypt_str(subject.pending.email_enc)  # type: ignore[union-attr]
        subj, body = templates.email(
            "email_otp", lang, code=code, minutes=s.email_otp_ttl_seconds // 60, purpose_label=templates.otp_purpose_label(purpose.value, lang)
        )
        bg.add_task(send_email, to, "email_otp", subj, body, {"code": code})  # meta is kept by the memory backend only
        return out

    async def verify(self, db: AsyncSession, subject: Subject, purpose: Purpose, proof: str) -> bool:
        """See VerificationMethod.verify. A wrong guess is COMMITTED before returning False (like
        accounts.register_failure), so the caller raising afterwards cannot roll the attempt back."""
        self._require_enabled()
        s = get_settings()
        purpose = Purpose(purpose)
        owner = _owner(subject)
        if owner is None:
            raise bad_request("otp_expired")
        now = _now()
        row = (
            await db.execute(
                select(EmailOtp.id, EmailOtp.code_hash)
                .where(
                    owner,
                    EmailOtp.subject_idx == subject.subject_idx,
                    EmailOtp.purpose == purpose.value,
                    EmailOtp.consumed_at.is_(None),
                    EmailOtp.expires_at > now,
                )
                .order_by(EmailOtp.created_at.desc())
                .limit(1)
            )
        ).first()
        if row is None:
            raise bad_request("otp_expired")

        counted = await db.execute(
            update(EmailOtp)
            .where(EmailOtp.id == row.id, EmailOtp.consumed_at.is_(None), EmailOtp.attempts < s.email_otp_max_attempts)
            .values(attempts=EmailOtp.attempts + 1)
            .execution_options(synchronize_session=False)
        )
        if counted.rowcount != 1:  # the budget is spent: destroy the code, even the right one fails now
            await db.execute(
                update(EmailOtp).where(EmailOtp.id == row.id, EmailOtp.consumed_at.is_(None)).values(consumed_at=now).execution_options(synchronize_session=False)
            )
            await db.commit()
            raise bad_request("otp_attempts_exceeded")

        proof = (proof or "").strip().replace(" ", "")
        if not same(row.code_hash, _hash(purpose.value, row.id, proof)):
            await db.commit()  # persist the attempt
            return False
        used = await db.execute(
            update(EmailOtp).where(EmailOtp.id == row.id, EmailOtp.consumed_at.is_(None)).values(consumed_at=now).execution_options(synchronize_session=False)
        )
        if used.rowcount != 1:  # consumed by a parallel request in the meantime
            raise bad_request("otp_expired")
        return True
