"""Replace the authenticator. Two ways in, one way out:

- signed in (e.g. with a backup code): password + a current code or backup code -> pending secret
- recovery: services/recovery.complete -> pending secret
- confirm: a code from the NEW app -> swap secrets, new backup codes, every session revoked, a fresh session,
  notification email. The old authenticator keeps working until this point, so an abandoned attempt changes nothing.
"""
from __future__ import annotations

import uuid

import jwt
from fastapi import BackgroundTasks, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import kv
from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import bad_request, unauthorized
from app.core.security import (
    decode_jwt,
    decrypt_str,
    encrypt_str,
    hash_token,
    new_backup_codes,
    new_totp_secret,
    verify_password,
    verify_totp,
)
from app.models import BackupCode, RecoveryRequest, User
from app.models.base import utcnow
from app.models.enums import RecoveryStatus
from app.schemas.api import TokenOut, TotpSetupInfo
from app.services.accounts import (
    check_account_open,
    is_locked,
    issue_session,
    lock_user,
    mail_user,
    register_failure,
    revoke_all,
    status_after_verify,
    totp_setup_payload,
    when,
)
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject
from app.services.verification.totp import is_totp_shaped


async def _current_factor(db: AsyncSession, user: User, code: str) -> bool:
    """A current authenticator code (replay-protected) or an unused backup code (consumed)."""
    code = (code or "").strip()
    if is_totp_shaped(code):
        return await registry.get("totp").verify(db, Subject(user=user), Purpose.SENSITIVE_ACTION, code)
    return await registry.verify_backup_code(db, user, code)


async def start_signed_in(db: AsyncSession, user: User, password: str, code: str, request: Request) -> TotpSetupInfo:
    user = await lock_user(db, user.id)
    if is_locked(user):
        raise bad_request("invalid_code")
    if not verify_password(password, user.password_hash) or not await _current_factor(db, user, code):
        await register_failure(db, user)
        raise bad_request("invalid_code")
    user.totp_pending_secret_enc = encrypt_str(new_totp_secret())
    await audit(db, "auth.totp_reenrol_started", user, "user", user.id, request)
    return totp_setup_payload(user, user.totp_pending_secret_enc, purpose="totp_reenrol")


async def confirm(db: AsyncSession, setup_token: str, code: str, request: Request, response: Response, bg: BackgroundTasks) -> TokenOut:
    try:
        data = decode_jwt(setup_token, "totp_reenrol")
        uid = uuid.UUID(data["sub"])
    except (jwt.PyJWTError, ValueError) as e:
        raise unauthorized("invalid_setup_token") from e
    # 5 tries per setup token (the token lives 10 min; this keeps guessing far below 1 in 10^5)
    if await kv.get_kv().incr(f"reenrol-att:{data.get('jti')}", get_settings().mfa_token_minutes * 120) > get_settings().otp_max_attempts:
        raise bad_request("otp_attempts_exceeded")
    if (await db.execute(select(User.id).where(User.id == uid))).first() is None:
        raise unauthorized("invalid_setup_token")
    user = await lock_user(db, uid)
    if not user.totp_pending_secret_enc:
        raise unauthorized("invalid_setup_token")
    check_account_open(user)
    step = verify_totp(decrypt_str(user.totp_pending_secret_enc), code)
    if step is None:
        raise bad_request("invalid_code")
    rid = data.get("rid")
    if rid:
        rr = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.id == uuid.UUID(rid), RecoveryRequest.user_id == user.id))).scalar_one_or_none()
        if rr is None or rr.status != RecoveryStatus.APPROVED:
            raise unauthorized("invalid_setup_token")  # cancelled in the meantime
        rr.status, rr.complete_token_hash, rr.cancel_token_hash, rr.requester_token_hash = RecoveryStatus.COMPLETED, None, None, None
        await audit(db, "recovery.completed", user, "recovery", rr.id, request)
    user.totp_secret_enc, user.totp_pending_secret_enc = user.totp_pending_secret_enc, None
    user.totp_last_step, user.totp_confirmed_at = step, utcnow()
    user.failed_logins, user.locked_until = 0, None
    # the new app IS the authenticator method again (a reset or removal left its row disabled), and proving it counts
    # like a first method: PENDING_VERIFY after an admin reset becomes ACTIVE / PENDING_KYC
    await registry.enrol(db, user, "totp")
    await status_after_verify(db, user)
    await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
    codes = new_backup_codes()
    for c in codes:
        db.add(BackupCode(user_id=user.id, code_hash=hash_token(c)))
    await revoke_all(db, user.id, "totp_reenrolled")
    access = await issue_session(db, user, request, response, bg)
    mail_user(bg, user, "totp_reenrolled", when=when())
    await audit(db, "auth.totp_reenrolled", user, "user", user.id, request, via="recovery" if rid else "signed_in")
    return TokenOut(access_token=access, must_change_password=user.must_change_password, backup_codes=codes)
