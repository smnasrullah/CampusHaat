"""Login and forgot-password with ANY one enrolled, enabled verification method (TOTP, Gmail OTP) or a backup code.

- Login: password first (unknown / locked / wrong all answer `invalid_credentials`), then the methods this account
  enrolled AND that are switched on, last used first. Enrolled methods but none switched on -> 403
  `no_method_available` (never a fresh authenticator setup on the password alone). No method at all (PENDING_VERIFY,
  admin-created accounts) -> the setup payload as before.
- Every wrong code of any method counts towards ONE lockout (`accounts.register_failure`). A locked account answers
  `invalid_code` BEFORE any check, so a correct code is not consumed (TOTP step, backup code or email code).
- Email codes: the caller contract of EmailOtpMethod.verify holds everywhere here: lock_user -> is_locked -> verify ->
  register_failure; nothing writes this subject's email_otps rows in the same transaction before verify.
- Forgot password: unknown account, method not enrolled, locked, wrong, expired and used-up codes all answer the
  same `invalid_code`. Reset email codes are keyed on the blind index of the identifier AS TYPED (canonicalised), never
  on the account's email index, so limits and cooldowns cannot link a phone number to an email address; the code goes
  only to the address stored on the account.
- Account types: every lookup is scoped by (identifier, account_type). Captcha counters and reset-code subjects carry
  the type too, so one account's failures never lock or slow down the same person's account of another type, and an
  account of another type is never revealed (it answers exactly like no account).
"""
from __future__ import annotations

import uuid

import jwt
from fastapi import BackgroundTasks, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.captcha import _canonical, captcha_after_failures, clear_failures, record_failure
from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import AppError, bad_request, forbidden, unauthorized
from app.core.net import rate_key_ip
from app.core.security import (
    blind_index,
    create_jwt,
    decode_jwt,
    decrypt_str,
    encrypt_str,
    hash_password,
    new_totp_secret,
    validate_password_strength,
    verify_password,
)
from app.models import User
from app.models.enums import AccountStatus, AccountType
from app.schemas.api import EmailOtpSendIn, LoginIn, LoginVerifyIn, MethodSetupRequired, MethodUse, MfaRequired, PasswordResetIn, TokenOut, TotpSetupInfo
from app.services import account_self
from app.services import registration as reg
from app.services.accounts import (
    check_account_open,
    find_user,
    is_locked,
    issue_session,
    lock_user,
    mail_user,
    register_failure,
    revoke_all,
    token_out,
    totp_setup_payload,
    when,
)
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject

BACKUP = "backup_code"
# errors of a proof that can no longer succeed: on the reset path they are masked as the generic answer
_MASKED = {"otp_expired", "otp_attempts_exceeded", "method_not_enrolled"}

# constant-time decoy so unknown accounts cost the same as known ones
_DECOY_HASH = hash_password("decoy-password-for-timing-1A")


def typed(account_type: str, identifier: str | None) -> str:
    """The key of an identifier for one account type (captcha counters). `user` keeps the bare identifier."""
    identifier = identifier or ""
    return identifier if account_type == AccountType.USER.value else f"{account_type}|{_canonical(identifier)}"


def reset_subject_idx(identifier: str, account_type: str) -> str:
    """Blind index of the identifier AS TYPED (canonicalised), per account type: reset codes of one type never answer
    for another."""
    canonical = _canonical(identifier)
    return blind_index(canonical if account_type == AccountType.USER.value else f"{account_type}|{canonical}")


def _mfa_user_id(token: str | None) -> uuid.UUID:
    try:
        return uuid.UUID(decode_jwt(token or "", "mfa")["sub"])
    except (jwt.PyJWTError, KeyError, ValueError) as e:
        raise unauthorized("invalid_mfa_token") from e


async def enrolled_keys(db: AsyncSession, user: User) -> list[str]:
    """Every method this user enrolled, switched on or not."""
    return [m.key for m in registry.all_methods() if await m.is_enrolled(db, user)]


async def _prove(db: AsyncSession, user: User, method: str, code: str, purpose: Purpose, subject_idx: str | None = None) -> bool:
    """True = proven, False = wrong (the caller counts it). Raises method_not_enrolled / otp_expired /
    otp_attempts_exceeded when the proof cannot succeed. The caller has already checked the lockout."""
    if method == BACKUP:
        return await registry.verify_backup_code(db, user, code)
    m = registry.get(method)
    if not await m.is_enrolled(db, user):
        raise bad_request("method_not_enrolled")
    subject = Subject(user=user, subject_idx=subject_idx or user.email_idx, email=decrypt_str(user.email_enc))
    return await m.verify(db, subject, purpose, code)


# -------------------------------------------------------------------- login
async def login(db: AsyncSession, body: LoginIn, request: Request) -> MfaRequired | TotpSetupInfo | MethodSetupRequired:
    key = typed(body.account_type, body.identifier)
    await captcha_after_failures("login", request, key)
    user = await find_user(db, body.identifier, AccountType(body.account_type))
    if user is not None:
        user = await lock_user(db, user.id)  # one attempt at a time per account
    # unknown account, locked account and wrong password all look the same (status, body and argon2 work)
    if user is None or is_locked(user):
        verify_password(body.password, _DECOY_HASH)
        await record_failure("login", request, key)
        raise unauthorized("invalid_credentials")
    if not verify_password(body.password, user.password_hash):
        await record_failure("login", request, key)
        await register_failure(db, user)
        raise unauthorized("invalid_credentials")
    await clear_failures("login", request, key)
    check_account_open(user)

    if not await enrolled_keys(db, user):  # no method yet: set one up (as before)
        enabled = [m.key for m in registry.enabled_methods()]
        if "totp" in enabled:
            # never hand out a CONFIRMED secret on the password alone (one left behind a disabled method row is still
            # live in the owner's app): only an unconfirmed setup secret is shown again
            if not user.totp_secret_enc or user.totp_confirmed_at is not None:
                user.totp_secret_enc = encrypt_str(new_totp_secret())
                user.totp_confirmed_at = user.totp_last_step = None
            return totp_setup_payload(user)
        return MethodSetupRequired(setup_token=create_jwt(str(user.id), "method_setup", get_settings().mfa_token_minutes * 2), methods=enabled)
    states = await registry.enrolled_enabled(db, user)
    if not states:  # every enrolled method is switched off: only support can help (Review Focus 1)
        raise forbidden("no_method_available")
    return MfaRequired(
        mfa_token=create_jwt(str(user.id), "mfa", get_settings().mfa_token_minutes),
        methods=[MethodUse(key=st.key, last_used_at=st.last_used_at) for st in states],
        default_method=states[0].key,
    )


async def login_verify(db: AsyncSession, body: LoginVerifyIn, request: Request, response: Response, bg: BackgroundTasks) -> TokenOut:
    if body.method != BACKUP:
        registry.get(body.method)  # 404 method_disabled while it is switched off
    user = await lock_user(db, _mfa_user_id(body.mfa_token))
    if is_locked(user):  # before any check: nothing is consumed or counted
        raise unauthorized("invalid_code")
    check_account_open(user)
    if not await _prove(db, user, body.method, body.code, Purpose.LOGIN):
        await register_failure(db, user)
        raise unauthorized("invalid_code")

    user.failed_logins, user.locked_until = 0, None
    if body.method != BACKUP:
        await registry.mark_used(db, user, body.method)
    if user.status == AccountStatus.DEACTIVATED:
        await account_self.reactivate(db, user, request)
    access = await issue_session(db, user, request, response, bg)
    await audit(db, "auth.login", user, "user", user.id, request, method=body.method)
    return token_out(request, access, user)


def legacy_totp_method(code: str) -> str:
    """/auth/login/totp: a 6-ASCII-digit code is an authenticator code, anything else a backup code."""
    c = (code or "").strip().replace(" ", "")
    return "totp" if len(c) == 6 and c.isascii() and c.isdigit() else BACKUP


# ---------------------------------------------------------- email code send
async def send_email_code(db: AsyncSession, body: EmailOtpSendIn, request: Request, bg: BackgroundTasks) -> dict:
    method = registry.get("email_otp")
    if body.purpose == "signup":
        return await reg.send_email_code(db, await reg.load(db, body.registration_token), request, bg)
    if body.purpose == "login":
        uid = _mfa_user_id(body.mfa_token)
        user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
        if user is None:
            raise unauthorized("invalid_mfa_token")
        check_account_open(user)
        if not await method.is_enrolled(db, user):
            raise bad_request("method_not_enrolled")
        subject = Subject(user=user, subject_idx=user.email_idx, email=decrypt_str(user.email_enc))
        return await method.begin(db, subject, Purpose.LOGIN, ip_key=rate_key_ip(request), bg=bg)
    # password_reset: the same answer for every identifier; mail only to an account that enrolled Gmail OTP
    identifier = (body.identifier or "").strip()
    subject_idx = reset_subject_idx(identifier, body.account_type)  # as typed, never user.email_idx (module docstring)
    user = await find_user(db, identifier, AccountType(body.account_type))
    if user is not None and await method.is_enrolled(db, user):
        subject = Subject(user=user, subject_idx=subject_idx, email=decrypt_str(user.email_enc))
    else:
        subject = Subject(subject_idx=subject_idx)
    return await method.begin(db, subject, Purpose.PASSWORD_RESET, ip_key=rate_key_ip(request), bg=bg)


# ----------------------------------------------------------- password reset
async def password_reset(db: AsyncSession, body: PasswordResetIn, request: Request, bg: BackgroundTasks) -> None:
    key = typed(body.account_type, body.identifier)
    await captcha_after_failures("reset", request, key)
    problems = validate_password_strength(body.new_password)
    if problems:
        raise bad_request("weak_password", "Password needs: " + ", ".join(problems))
    if body.method != BACKUP:
        registry.get(body.method)  # which methods are on is public; says nothing about the account
    user = await find_user(db, body.identifier, AccountType(body.account_type))
    if user is not None:
        user = await lock_user(db, user.id)
    ok = await _reset_proof(db, user, body) if user is not None and not is_locked(user) else None
    if not ok:  # None = nothing was checked, False = a wrong guess: the answer is the same
        await record_failure("reset", request, key)
        if ok is False:
            await register_failure(db, user)  # type: ignore[arg-type]
        raise bad_request("invalid_code")
    assert user is not None

    await clear_failures("reset", request, key)
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    user.failed_logins, user.locked_until = 0, None
    user.totp_pending_secret_enc = None  # a re-enrolment started with the old password does not survive it
    if body.method != BACKUP:
        await registry.mark_used(db, user, body.method)
    await revoke_all(db, user.id, "password_reset")  # every device is logged out
    mail_user(bg, user, "password_changed", when=when())
    await audit(db, "auth.password_reset", user, "user", user.id, request, method=body.method)


async def _reset_proof(db: AsyncSession, user: User, body: PasswordResetIn) -> bool | None:
    """True = proven, False = wrong guess (a lockout strike), None = the proof could not succeed (no live code,
    attempts used up, method not enrolled): masked as the generic answer, not a strike."""
    try:
        return await _prove(db, user, body.method, body.code, Purpose.PASSWORD_RESET, subject_idx=reset_subject_idx(body.identifier, body.account_type))
    except AppError as e:
        if isinstance(e.detail, dict) and e.detail.get("code") in _MASKED:
            return None
        raise
