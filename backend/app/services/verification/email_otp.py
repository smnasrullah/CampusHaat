"""Six-digit codes mailed to the account's address. Built, but OFF until VERIFICATION_METHODS lists `email_otp`.

- 6 digits from `secrets`; only an HMAC of (purpose, row id, code) is stored, compared in constant time.
- Single use, EMAIL_OTP_TTL_SECONDS (10 min), EMAIL_OTP_MAX_ATTEMPTS (5) guesses then the code is destroyed.
  The attempt counter is one conditional UPDATE, so parallel guesses cannot get more tries.
- Bound to purpose AND subject (user or pending sign-up, and the blind index of the address).
- Resend cooldown per subject+purpose, and EMAIL_OTP_SENDS_PER_HOUR per subject AND per IP. These are always on
  (they do not follow RATE_LIMIT_ENABLED), and they are keyed on the blind index of the address, so an unknown
  address is limited exactly like a known one: a 429 says nothing about whether an account exists.
- EMAIL_OTP_PER_ADDRESS_PER_DAY mails per destination address per day for the unauthenticated purposes (signup,
  password_reset, email_claim), SILENT: over it the answer is unchanged and nothing changes (no older code is killed,
  no row, no mail; no 429, so the cap reveals nothing). login / sensitive_action / enrol are exempt.
- The code goes only into the mail body (and the memory test outbox). It is never logged.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta

from fastapi import BackgroundTasks
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import engine
from app.core.errors import bad_request, not_found, too_many
from app.core.kv import get_kv
from app.core.messaging import send_email
from app.core.security import blind_index, decrypt_str, new_otp, normalize_email, otp_hash, same
from app.models import EmailOtp, User, UserVerificationMethod
from app.models.base import utcnow
from app.services import templates
from app.services.verification.base import Purpose, Subject


# purposes reachable without authentication get the silent per-address daily cap; LOGIN (password proven),
# SENSITIVE_ACTION and ENROL (signed in) never do, so strangers cannot use up a victim's daily budget and lock them out
_DAY_CAPPED = frozenset({Purpose.SIGNUP, Purpose.PASSWORD_RESET, Purpose.EMAIL_CLAIM})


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
        # both counters always move (no short-circuit): per address and per IP. The address has two hourly budgets:
        # what anyone can trigger without signing in (sign-up, reset, claim) never uses up the owner's login / step-up
        budget = "anon" if purpose in _DAY_CAPPED else "auth"
        sub_ok, sub_retry = await kv.hit(f"eotp-sub:{subject.subject_idx}:{budget}", s.email_otp_sends_per_hour, 3600)
        ip_ok, ip_retry = await kv.hit(f"eotp-ip:{ip_key}", s.email_otp_sends_per_hour, 3600)
        if not (sub_ok and ip_ok):
            raise too_many("otp_send_limit", retry_after=max(sub_retry, ip_retry))
        out = {"resend_after": s.email_otp_resend_cooldown}
        owner = _owner(subject)
        to, lang = "", "bn"
        if subject.user is not None:
            lang = subject.user.profile.language if subject.user.profile else "bn"
            to = subject.email or decrypt_str(subject.user.email_enc)
        elif subject.pending is not None:
            lang = subject.pending.language or "bn"
            to = subject.email or decrypt_str(subject.pending.email_enc)
        if purpose in _DAY_CAPPED:
            # silent daily cap per DESTINATION address, only for purposes anyone can trigger without signing in.
            # Checked before anything is written: over it nothing changes (no older code killed, no row, no mail) and
            # the answer is identical. An unknown subject makes the same KV call, keyed on its subject index.
            day_key = f"eotp-day:{blind_index(normalize_email(to)) if to else subject.subject_idx}"
            day_ok, _ = await kv.hit(day_key, s.email_otp_per_address_per_day, 86400)
            if not day_ok:
                return out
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

        subj, body = templates.email(
            "email_otp", lang, code=code, minutes=s.email_otp_ttl_seconds // 60, purpose_label=templates.otp_purpose_label(purpose.value, lang)
        )
        bg.add_task(send_email, to, "email_otp", subj, body, {"code": code})  # meta is kept by the memory backend only
        return out

    async def verify(self, db: AsyncSession, subject: Subject, purpose: Purpose, proof: str) -> bool:
        """See VerificationMethod.verify. The attempt counter (and destroying an exhausted code) is written in its OWN
        short transaction, so it survives the caller's rollback after a wrong guess, and the caller's transaction,
        its pending changes and its `lock_user` row lock are never committed or released here. Only a successful
        check writes into the caller's transaction (consumed_at), so a caller that refuses afterwards rolls it back."""
        self._require_enabled()
        s = get_settings()
        purpose = Purpose(purpose)
        owner = _owner(subject)
        if owner is None:
            raise bad_request("otp_expired")
        now = _now()
        with db.no_autoflush:  # never flush the caller's pending changes (that would also take SQLite's write lock)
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

        live = (EmailOtp.id == row.id, EmailOtp.consumed_at.is_(None))
        count_attempt = update(EmailOtp).where(*live, EmailOtp.attempts < s.email_otp_max_attempts).values(attempts=EmailOtp.attempts + 1)
        if await _own_transaction(db, count_attempt) != 1:  # the budget is spent: destroy the code, even the right one fails now
            await _own_transaction(db, update(EmailOtp).where(*live).values(consumed_at=now))
            raise bad_request("otp_attempts_exceeded")

        proof = (proof or "").strip().replace(" ", "")
        if not same(row.code_hash, _hash(purpose.value, row.id, proof)):
            return False
        used = await db.execute(update(EmailOtp).where(*live).values(consumed_at=now).execution_options(synchronize_session=False))
        if used.rowcount != 1:  # consumed by a parallel request in the meantime
            raise bad_request("otp_expired")
        return True


async def _sqlite_caller_is_writing(db: AsyncSession) -> bool:
    """SQLite has one writer per file: a second connection would wait on the caller's open write transaction until
    the busy timeout. True only on SQLite while the caller's connection is inside such a transaction."""
    if engine.dialect.name != "sqlite":
        return False
    raw = await (await db.connection()).get_raw_connection()
    return bool(getattr(raw.driver_connection, "in_transaction", False))


async def _own_transaction(db: AsyncSession, stmt) -> int:
    """Run one UPDATE in a separate, immediately committed transaction and return its rowcount.

    PostgreSQL (production): always a separate connection, so the row lock on email_otps serialises parallel guesses
    and nothing of the caller is touched. SQLite (tests/dev) falls back to the caller's connection only when the
    caller already holds the single write lock (a separate connection could not write before the caller ends);
    there the attempt is in the caller's transaction, which is the best SQLite allows."""
    if await _sqlite_caller_is_writing(db):
        return (await db.execute(stmt.execution_options(synchronize_session=False))).rowcount
    async with engine.begin() as conn:
        return (await conn.execute(stmt)).rowcount
