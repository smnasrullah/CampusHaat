"""Authenticator app (TOTP). The logic is the pre-registry one, unchanged: 6 ASCII digits, +-1 step of clock drift,
and a used step can never be used again (`users.totp_last_step`)."""
from __future__ import annotations

from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import not_found
from app.core.security import decrypt_str, verify_totp
from app.models import User, UserVerificationMethod
from app.services.verification.base import Purpose, Subject, verify_backup_code


def _is_totp_shaped(code: str) -> bool:
    c = code.replace(" ", "")
    return len(c) == 6 and c.isascii() and c.isdigit()


def check_totp(user: User, code: str) -> bool:
    """A current code of the user's authenticator; moves the replay guard forward on success."""
    if not user.totp_secret_enc:
        return False
    step = verify_totp(decrypt_str(user.totp_secret_enc), code, user.totp_last_step)
    if step is None:
        return False
    user.totp_last_step = step
    return True


class TotpMethod:
    key = "totp"

    def is_enabled(self) -> bool:
        return self.key in get_settings().enabled_methods

    async def is_enrolled(self, db: AsyncSession, user: User) -> bool:
        row = (
            await db.execute(select(UserVerificationMethod.disabled_at).where(UserVerificationMethod.user_id == user.id, UserVerificationMethod.method == self.key))
        ).first()
        if row is not None and row.disabled_at is not None:
            return False
        # accounts from before the registry have no method row: a confirmed authenticator is the enrolment
        return bool(user.totp_secret_enc and user.totp_confirmed_at)

    async def begin(self, db: AsyncSession, subject: Subject, purpose: Purpose, *, ip_key: str, bg: BackgroundTasks) -> dict:
        if not self.is_enabled():
            raise not_found("method_disabled")
        return {}  # nothing to send: the code is in the user's app

    async def verify(self, db: AsyncSession, subject: Subject, purpose: Purpose, proof: str) -> bool:
        if not self.is_enabled():
            raise not_found("method_disabled")
        if subject.user is None:
            return False
        return check_totp(subject.user, (proof or "").strip())


async def check_second_factor(db: AsyncSession, user: User, code: str) -> bool:
    """A current TOTP code (replay-protected) or an unused backup code (consumed). The pre-registry second factor,
    kept for the callers in routers/auth.py and totp_reenrol.py until they move to the registry."""
    code = (code or "").strip()
    if _is_totp_shaped(code):
        return check_totp(user, code)
    return await verify_backup_code(db, user, code)
