"""Managing a signed-in user's verification methods (security settings), and the first method of an account that has
none while the authenticator app is switched off ("method_setup" token from /auth/login).

- Overview: the caller's own methods, never a secret, a code or a hash.
- Add Gmail OTP: a code mailed to the STORED address (purpose ENROL) proves it -> enrolled, `email_verified_at` set.
- Add TOTP (users without one): step-up with a method they have -> pending secret -> a code from the new app
  confirms it; backup codes are issued if the user has none left.
- Remove: proven with a DIFFERENT enrolled method (never a code of the method being removed, never a backup code;
  Review Focus 5), never the last usable method. Removing TOTP wipes its secret, replay step, pending secret and the
  backup codes, so no zero-method fallback can ever hand the old secret back. Other sessions are revoked.
- Every code check follows the EmailOtpMethod.verify caller contract: lock_user -> is_locked (locked: refuse WITHOUT
  checking) -> verify -> register_failure on a wrong code. Subjects come from stored data only.
"""
from __future__ import annotations

import uuid

import jwt
from fastapi import BackgroundTasks, Request, Response
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import kv
from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import bad_request, forbidden, unauthorized
from app.core.net import rate_key_ip
from app.core.security import decode_jwt, decrypt_str, encrypt_str, hash_token, new_backup_codes, new_totp_secret, verify_totp
from app.models import BackupCode, User, UserVerificationMethod
from app.models.base import utcnow
from app.models.enums import Role
from app.schemas.api import MethodStatus, TokenOut, TotpSetupInfo, VerificationOverview
from app.services import templates
from app.services.accounts import (
    check_account_open,
    is_locked,
    issue_session,
    lock_user,
    mail_user,
    register_failure,
    require_step_up,
    revoke_all,
    status_after_verify,
    totp_setup_payload,
    when,
)
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject

STEP_UP_FAILED = "auth.step_up_failed"
BACKUP = "backup_code"


def _subject(user: User) -> Subject:
    return Subject(user=user, subject_idx=user.email_idx, email=decrypt_str(user.email_enc))


def _lang(user: User) -> str:
    return user.profile.language if user.profile else "bn"


def _mail(bg: BackgroundTasks, user: User, template: str, key: str) -> None:
    mail_user(bg, user, template, method=templates.method_label(key, _lang(user)), when=when())


async def _unused_backup_codes(db: AsyncSession, user: User) -> int:
    return (await db.execute(select(func.count()).select_from(BackupCode).where(BackupCode.user_id == user.id, BackupCode.used_at.is_(None)))).scalar_one()


async def _new_backup_codes(db: AsyncSession, user: User) -> list[str]:
    await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
    codes = new_backup_codes()
    for c in codes:
        db.add(BackupCode(user_id=user.id, code_hash=hash_token(c)))
    return codes


# ------------------------------------------------------------------ overview
async def overview(db: AsyncSession, user: User) -> VerificationOverview:
    rows = {r.method: r for r in (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))).scalars()}
    methods = []
    for m in registry.all_methods():
        enrolled = await m.is_enrolled(db, user)
        r = rows.get(m.key)
        enrolled_at = (r.enrolled_at if r else (user.totp_confirmed_at if m.key == "totp" else None)) if enrolled else None
        methods.append(MethodStatus(key=m.key, enabled=m.is_enabled(), enrolled=enrolled, enrolled_at=enrolled_at, last_used_at=r.last_used_at if (r and enrolled) else None))
    return VerificationOverview(
        methods=methods,
        email_verified=user.email_verified_at is not None,
        verified_via=user.verified_via,
        backup_codes_left=await _unused_backup_codes(db, user),
    )


# ------------------------------------------------------------- Gmail OTP
async def send_email_code(db: AsyncSession, user: User, purpose: str, request: Request, bg: BackgroundTasks) -> dict:
    method = registry.get("email_otp")
    enrolled = await method.is_enrolled(db, user)
    if purpose == Purpose.ENROL and enrolled:
        raise bad_request("method_already_enrolled")
    if purpose == Purpose.SENSITIVE_ACTION and not enrolled:
        raise bad_request("method_not_enrolled")
    return await method.begin(db, _subject(user), Purpose(purpose), ip_key=rate_key_ip(request), bg=bg)


async def enrol_email(db: AsyncSession, user: User, code: str, request: Request, bg: BackgroundTasks) -> VerificationOverview:
    """"Verify your email": a code mailed to the stored address enrols Gmail OTP."""
    method = registry.get("email_otp")
    user = await lock_user(db, user.id)
    if is_locked(user):  # before any check: the right code is not consumed
        raise forbidden("invalid_code")
    if await method.is_enrolled(db, user):
        raise bad_request("method_already_enrolled")
    if not await method.verify(db, _subject(user), Purpose.ENROL, code):
        await register_failure(db, user)
        raise forbidden("invalid_code")
    user.failed_logins = 0
    await registry.enrol(db, user, "email_otp")
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
    await audit(db, "auth.method_enrolled", user, "user", user.id, request, method="email_otp")
    _mail(bg, user, "method_added", "email_otp")
    return await overview(db, user)


# ------------------------------------------------------------------ TOTP
async def start_totp(db: AsyncSession, user: User, proof_method: str, code: str, request: Request) -> TotpSetupInfo:
    """An authenticator for a user who has none, proven with a method they have. Re-enrolment keeps its own route."""
    if await registry.get("totp").is_enrolled(db, user):
        raise bad_request("method_already_enrolled")
    user = await require_step_up(db, user, proof_method, code, request, STEP_UP_FAILED)
    user.totp_pending_secret_enc = encrypt_str(new_totp_secret())
    await audit(db, "auth.totp_enrol_started", user, "user", user.id, request, via=proof_method)
    return totp_setup_payload(user, user.totp_pending_secret_enc, purpose="totp_enrol")


async def confirm_totp(db: AsyncSession, user: User, setup_token: str, code: str, request: Request, bg: BackgroundTasks) -> dict:
    try:
        data = decode_jwt(setup_token, "totp_enrol")
        uid = uuid.UUID(data["sub"])
    except (jwt.PyJWTError, KeyError, ValueError) as e:
        raise unauthorized("invalid_setup_token") from e
    if uid != user.id:  # someone else's token
        raise unauthorized("invalid_setup_token")
    s = get_settings()
    # 5 tries per setup token (the token lives 2x mfa minutes)
    if await kv.get_kv().incr(f"totp-enrol-att:{data.get('jti')}", s.mfa_token_minutes * 120) > s.otp_max_attempts:
        raise bad_request("otp_attempts_exceeded")
    user = await lock_user(db, user.id)
    if await registry.get("totp").is_enrolled(db, user):
        raise bad_request("method_already_enrolled")
    if not user.totp_pending_secret_enc:  # cleared by a password change / reset in the meantime
        raise unauthorized("invalid_setup_token")
    step = verify_totp(decrypt_str(user.totp_pending_secret_enc), code)
    if step is None:
        raise bad_request("invalid_code")
    user.totp_secret_enc, user.totp_pending_secret_enc = user.totp_pending_secret_enc, None
    user.totp_last_step, user.totp_confirmed_at = step, utcnow()
    await registry.enrol(db, user, "totp")
    codes = await _new_backup_codes(db, user) if await _unused_backup_codes(db, user) == 0 else None
    await audit(db, "auth.method_enrolled", user, "user", user.id, request, method="totp")
    _mail(bg, user, "method_added", "totp")
    return {"backup_codes": codes}


# ---------------------------------------------------------------- remove
async def _others_usable(db: AsyncSession, user: User, key: str) -> bool:
    return any(st.key != key for st in await registry.enrolled_enabled(db, user))


async def _disable(db: AsyncSession, user: User, key: str) -> None:
    row = (
        await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id, UserVerificationMethod.method == key))
    ).scalar_one_or_none()
    if row is None:  # a TOTP from before the registry has no row yet
        row = UserVerificationMethod(user_id=user.id, method=key, enrolled_at=user.totp_confirmed_at or utcnow())
        db.add(row)
    row.disabled_at = utcnow()
    if key == "totp":  # nothing of the old authenticator may survive (signin.py's zero-method fallback reuses a secret)
        user.totp_secret_enc = user.totp_confirmed_at = user.totp_last_step = user.totp_pending_secret_enc = None
        await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
    await db.flush()


async def remove(db: AsyncSession, user: User, key: str, proof_method: str, code: str, request: Request, bg: BackgroundTasks) -> VerificationOverview:
    m = registry.get(key, require_enabled=False)  # unknown -> 404; a switched-off method may still be removed
    if not await m.is_enrolled(db, user):
        raise bad_request("method_not_enrolled")
    if key == "totp" and user.has_role(Role.ADMIN):  # admin step-up is authenticator-only: an admin always keeps it
        raise bad_request("admin_requires_totp")
    if proof_method in (key, BACKUP):  # Review Focus 5: refused before any check, nothing is consumed
        raise bad_request("proof_must_be_other_method")
    if not await _others_usable(db, user, key):
        raise bad_request("last_method")
    user = await require_step_up(db, user, proof_method, code, request, STEP_UP_FAILED)
    # again under the row lock: two parallel removals (each proven by the other method) must not leave zero methods
    if not await m.is_enrolled(db, user):
        raise bad_request("method_not_enrolled")
    if not await _others_usable(db, user, key):
        raise bad_request("last_method")
    await _disable(db, user, key)
    await revoke_all(db, user.id, "method_removed", keep=getattr(request.state, "session_id", None))
    await audit(db, "auth.method_removed", user, "user", user.id, request, method=key, via=proof_method)
    _mail(bg, user, "method_removed", key)
    return await overview(db, user)


# ---------------------------------------------------------- backup codes
async def regenerate_backup_codes(db: AsyncSession, user: User, proof_method: str, code: str, request: Request) -> dict:
    if not await registry.get("totp", require_enabled=False).is_enrolled(db, user):
        raise bad_request("method_not_enrolled")  # backup codes belong to the authenticator
    user = await require_step_up(db, user, proof_method, code, request, STEP_UP_FAILED)
    codes = await _new_backup_codes(db, user)
    await audit(db, "auth.backup_codes_regenerated", user, "user", user.id, request, via=proof_method)
    return {"backup_codes": codes}


# ------------------------------- first method while TOTP is off (method_setup)
async def _setup_user(db: AsyncSession, setup_token: str) -> tuple[User, dict]:
    try:
        data = decode_jwt(setup_token, "method_setup")
        uid = uuid.UUID(data["sub"])
    except (jwt.PyJWTError, KeyError, ValueError) as e:
        raise unauthorized("invalid_setup_token") from e
    user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    if user is None:
        raise unauthorized("invalid_setup_token")
    return user, data


async def _has_any_method(db: AsyncSession, user: User) -> bool:
    return any([await m.is_enrolled(db, user) for m in registry.all_methods()])


async def setup_send(db: AsyncSession, setup_token: str, request: Request, bg: BackgroundTasks) -> dict:
    method = registry.get("email_otp")
    user, _ = await _setup_user(db, setup_token)
    check_account_open(user)
    if await _has_any_method(db, user):
        raise bad_request("method_already_enrolled")
    return await method.begin(db, _subject(user), Purpose.ENROL, ip_key=rate_key_ip(request), bg=bg)


async def setup_confirm(db: AsyncSession, setup_token: str, code: str, request: Request, response: Response, bg: BackgroundTasks) -> TokenOut:
    """Same guarantees as /auth/totp/confirm: 5 tries per token, account open, then the first method + a session."""
    method = registry.get("email_otp")
    user, data = await _setup_user(db, setup_token)
    s = get_settings()
    if await kv.get_kv().incr(f"method-setup-att:{data.get('jti')}", s.mfa_token_minutes * 120) > s.otp_max_attempts:
        raise bad_request("otp_attempts_exceeded")
    user = await lock_user(db, user.id)
    if is_locked(user):  # before any check: the right code is not consumed
        raise bad_request("invalid_code")
    check_account_open(user)
    if await _has_any_method(db, user):
        raise bad_request("method_already_enrolled")
    if not await method.verify(db, _subject(user), Purpose.ENROL, code):
        await register_failure(db, user)
        raise bad_request("invalid_code")
    user.failed_logins, user.locked_until = 0, None
    await registry.enrol(db, user, "email_otp")
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
    await status_after_verify(db, user)
    access = await issue_session(db, user, request, response, bg)
    await audit(db, "auth.method_enrolled", user, "user", user.id, request, method="email_otp", via="method_setup")
    return TokenOut(access_token=access, must_change_password=user.must_change_password)
