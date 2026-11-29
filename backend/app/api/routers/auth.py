import uuid
from datetime import timedelta

import jwt
from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from sqlalchemy import select

from app.core import kv
from app.core.captcha import CaptchaRequired, captcha_after_failures, clear_failures, record_failure
from app.core.config import get_settings
from app.core.deps import DB, CurrentUser, audit, current_user_any
from app.core.errors import bad_request, not_found, unauthorized
from app.core.ratelimit import RateLimit
from app.core.security import (
    create_jwt,
    decode_jwt,
    decrypt_str,
    encrypt_str,
    hash_password,
    hash_token,
    new_backup_codes,
    new_totp_secret,
    validate_password_strength,
    verify_password,
    verify_totp,
)
from app.models import BackupCode, RefreshToken, User, UserSession
from app.models.base import utcnow
from app.models.enums import AccountStatus
from app.schemas.api import (
    EmailOtpSendIn,
    EmailOtpSent,
    LinkTokenIn,
    LoginIn,
    MeOut,
    MethodsOut,
    MfaRequired,
    PasswordChangeIn,
    PasswordResetIn,
    ProfileUpdate,
    RecoveryCompleteIn,
    RecoveryStartIn,
    RecoveryVerifyIn,
    ReenrolStartIn,
    RegisterIn,
    RegistrationStarted,
    RegistrationCodeIn,
    RegistrationMethodIn,
    RevokeAllIn,
    SessionOut,
    TokenOut,
    TotpConfirmIn,
    TotpEnrolInfo,
    TotpLoginIn,
    TotpSetupInfo,
)
from app.services import accounts
from app.services import recovery as recovery_svc
from app.services import registration as reg
from app.services import totp_reenrol
from app.services.accounts import (
    DEVICE_COOKIE,
    REFRESH_COOKIE,
    short_device,
    check_account_open,
    find_user,
    is_locked,
    issue_session,
    lock_user,
    mail_user,
    register_failure,
    revoke_all,
    revoke_session,
    totp_setup_payload,
    when,
)
from app.services.common import user_email, user_phone
from app.services.verification.registry import require_method

router = APIRouter(prefix="/auth", tags=["auth"])
me_router = APIRouter(prefix="/me", tags=["me"])

# constant-time decoy so unknown accounts cost the same as known ones
_DECOY_HASH = hash_password("decoy-password-for-timing-1A")


@router.get("/config")
async def auth_config():
    """Public settings the sign-up / login pages need (no secrets)."""
    s = get_settings()
    return {
        "captcha": s.captcha_backend,
        "turnstile_site_key": s.turnstile_site_key if s.captcha_backend == "turnstile" else None,
        "email_otp_minutes": s.email_otp_ttl_seconds // 60,
        "registration_hours": s.registration_hours,
    }


@router.get("/methods", response_model=MethodsOut, dependencies=[Depends(RateLimit(120, 600, "auth-methods"))])
async def auth_methods():
    """Public: every verification method and whether it is switched on (config order)."""
    return {"methods": reg.methods_status()}


# ----------------------------------------------------------------- register
@router.post("/register", response_model=RegistrationStarted, status_code=202, dependencies=[Depends(RateLimit(10, 3600, "register")), Depends(CaptchaRequired())])
async def register(body: RegisterIn, db: DB, request: Request):
    """Starts a sign-up and sends nothing. The account exists only once one enabled method proves it."""
    return await reg.start(db, body, request)


@router.post("/register/method", response_model=TotpEnrolInfo | EmailOtpSent, dependencies=[Depends(RateLimit(20, 600, "reg-method"))])
async def register_method(body: RegistrationMethodIn, db: DB, request: Request, bg: BackgroundTasks):
    """Public, needs the registration token. totp -> the secret to scan; email_otp -> a code is mailed."""
    return await reg.choose_method(db, await reg.load(db, body.registration_token), body.method, request, bg)


@router.post("/register/totp/confirm", response_model=TokenOut, dependencies=[Depends(RateLimit(10, 600, "reg-totp-confirm"))])
async def register_totp_confirm(body: RegistrationCodeIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    return await reg.confirm_totp(db, await reg.load(db, body.registration_token, lock=True), body.code, request, response, bg)


@router.post(
    "/register/email-otp/verify", response_model=TokenOut,
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(10, 600, "reg-email-otp-verify"))],
)
async def register_email_otp_verify(body: RegistrationCodeIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    return await reg.verify_email_code(db, await reg.load(db, body.registration_token), body.code, request, response, bg)


@router.post("/email-otp/send", response_model=EmailOtpSent, dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(20, 600, "email-otp-send"))])
async def email_otp_send(body: EmailOtpSendIn, db: DB, request: Request, bg: BackgroundTasks):
    """Public. Sign-up: needs the registration token; the code goes to the address stored on the sign-up."""
    return await reg.send_email_code(db, await reg.load(db, body.registration_token), request, bg)


@router.post("/totp/confirm", response_model=TokenOut, dependencies=[Depends(RateLimit(10, 600, "totp-confirm"))])
async def confirm_totp(body: TotpConfirmIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    try:
        data = decode_jwt(body.setup_token, "totp_setup")
    except jwt.PyJWTError as e:
        raise unauthorized("invalid_setup_token") from e
    # 5 tries per setup token, on top of the per-IP limit
    if await kv.get_kv().incr(f"totp-setup-att:{data.get('jti')}", get_settings().mfa_token_minutes * 120) > get_settings().otp_max_attempts:
        raise bad_request("otp_attempts_exceeded")
    user = await lock_user(db, uuid.UUID(data["sub"]))
    check_account_open(user)
    if user.totp_confirmed_at is not None:
        raise bad_request("totp_already_confirmed")
    step = verify_totp(decrypt_str(user.totp_secret_enc), body.code)  # type: ignore[arg-type]
    if step is None:
        raise bad_request("invalid_code")
    user.totp_confirmed_at = utcnow()
    user.totp_last_step = step
    if user.status == AccountStatus.PENDING_VERIFY:
        # only reachable for rows created after email + phone were proven (registration service / audited admin path)
        user.status = AccountStatus.PENDING_KYC
        user.kyc_deadline = utcnow() + timedelta(days=get_settings().kyc_grace_days)
    codes = new_backup_codes()
    for c in codes:
        db.add(BackupCode(user_id=user.id, code_hash=hash_token(c)))
    access = await issue_session(db, user, request, response, bg)
    await audit(db, "auth.totp_confirmed", user, "user", user.id, request)
    return TokenOut(access_token=access, must_change_password=user.must_change_password, backup_codes=codes)


# -------------------------------------------------------------------- login
@router.post("/login", response_model=MfaRequired | TotpSetupInfo, dependencies=[Depends(RateLimit(15, 300, "login"))])
async def login(body: LoginIn, db: DB, request: Request):
    await captcha_after_failures("login", request, body.identifier)
    user = await find_user(db, body.identifier)
    if user is not None:
        user = await lock_user(db, user.id)  # one attempt at a time per account
    # unknown account, locked account and wrong password all look the same (status, body and argon2 work)
    if user is None or is_locked(user):
        verify_password(body.password, _DECOY_HASH)
        await record_failure("login", request, body.identifier)
        raise unauthorized("invalid_credentials")
    if not verify_password(body.password, user.password_hash):
        await record_failure("login", request, body.identifier)
        await register_failure(db, user)
        raise unauthorized("invalid_credentials")
    await clear_failures("login", request, body.identifier)
    check_account_open(user)

    if user.totp_confirmed_at is None:
        if not user.totp_secret_enc:
            user.totp_secret_enc = encrypt_str(new_totp_secret())
        return totp_setup_payload(user)
    return MfaRequired(mfa_token=create_jwt(str(user.id), "mfa", get_settings().mfa_token_minutes))


@router.post("/login/totp", response_model=TokenOut, dependencies=[Depends(RateLimit(15, 300, "login-totp"))])
async def login_totp(body: TotpLoginIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    try:
        data = decode_jwt(body.mfa_token, "mfa")
    except jwt.PyJWTError as e:
        raise unauthorized("invalid_mfa_token") from e
    user = await lock_user(db, uuid.UUID(data["sub"]))
    if is_locked(user):
        raise unauthorized("invalid_code")
    check_account_open(user)
    if not await totp_reenrol.check_second_factor(db, user, body.code):
        await register_failure(db, user)
        raise unauthorized("invalid_code")

    user.failed_logins, user.locked_until = 0, None
    access = await issue_session(db, user, request, response, bg)
    await audit(db, "auth.login", user, "user", user.id, request)
    return TokenOut(access_token=access, must_change_password=user.must_change_password)


@router.post("/refresh", response_model=TokenOut, dependencies=[Depends(RateLimit(60, 300, "refresh"))])
async def refresh(db: DB, request: Request, response: Response, bg: BackgroundTasks):
    raw = request.cookies.get(REFRESH_COOKIE)
    if not raw:  # every signed-out visit asks: "no session" is an answer, not an error in their console
        return Response(status_code=204)
    stmt = select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()  # a token rotates once: a parallel use of it waits, then counts as reuse
    tok = (await db.execute(stmt)).scalar_one_or_none()
    if tok is None:
        raise unauthorized("invalid_refresh_token")
    if tok.revoked_at is not None:
        # a rotated-out token was replayed => assume theft, kill the whole family (= that session)
        await revoke_session(db, tok.family_id, "refresh_reuse")
        await db.commit()
        raise unauthorized("refresh_token_reuse")
    if tok.expires_at < utcnow():
        raise unauthorized("refresh_token_expired")
    session = (await db.execute(select(UserSession).where(UserSession.id == tok.family_id))).scalar_one_or_none()
    if session is None or session.revoked_at is not None:
        raise unauthorized("session_revoked")
    user = (await db.execute(select(User).where(User.id == tok.user_id))).scalar_one()
    check_account_open(user)
    tok.revoked_at = utcnow()
    access = await issue_session(db, user, request, response, bg, session=session)
    return TokenOut(access_token=access, must_change_password=user.must_change_password)


@router.post("/logout", status_code=204)
async def logout(db: DB, request: Request, response: Response):
    """Public on purpose: it only ends the session named by the caller's own httpOnly refresh cookie."""
    raw = request.cookies.get(REFRESH_COOKIE)
    if raw:
        tok = (await db.execute(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw)))).scalar_one_or_none()
        if tok:
            await revoke_session(db, tok.family_id, "logout")
    response.delete_cookie(REFRESH_COOKIE, path=f"{get_settings().api_prefix}/auth")


@router.post("/logout-all", status_code=204)
async def logout_all(db: DB, user: CurrentUser, request: Request, response: Response):
    await revoke_all(db, user.id, "logout_all")
    await audit(db, "auth.logout_all", user, "user", user.id, request)
    response.delete_cookie(REFRESH_COOKIE, path=f"{get_settings().api_prefix}/auth")


# ----------------------------------------------------------- password flows
@router.post("/password/reset", status_code=204, dependencies=[Depends(RateLimit(5, 600, "pw-reset"))])
async def password_reset(body: PasswordResetIn, db: DB, request: Request, bg: BackgroundTasks):
    """Forgot password: proven with the authenticator app (or a backup code). Same answer for unknown accounts."""
    await captcha_after_failures("reset", request, body.identifier)
    problems = validate_password_strength(body.new_password)
    if problems:
        raise bad_request("weak_password", "Password needs: " + ", ".join(problems))
    user = await find_user(db, body.identifier)
    if user is not None:
        user = await lock_user(db, user.id)
    generic = bad_request("invalid_code")
    if user is None or user.totp_confirmed_at is None or is_locked(user):
        await record_failure("reset", request, body.identifier)
        raise generic
    if not await totp_reenrol.check_second_factor(db, user, body.code):
        await record_failure("reset", request, body.identifier)
        await register_failure(db, user)
        raise generic
    await clear_failures("reset", request, body.identifier)
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    user.failed_logins, user.locked_until = 0, None
    user.totp_pending_secret_enc = None  # a re-enrolment started with the old password does not survive it
    await revoke_all(db, user.id, "password_reset")  # every device is logged out
    mail_user(bg, user, "password_changed", when=when())
    await audit(db, "auth.password_reset", user, "user", user.id, request)


@router.post("/password/change", status_code=204, dependencies=[Depends(RateLimit(10, 600, "pw-change"))])
async def password_change(body: PasswordChangeIn, db: DB, request: Request, bg: BackgroundTasks, user: User = Depends(current_user_any)):
    user = await lock_user(db, user.id)
    if is_locked(user):
        raise bad_request("wrong_password")
    if not verify_password(body.current_password, user.password_hash):
        await register_failure(db, user)
        raise bad_request("wrong_password")
    if body.new_password == body.current_password:  # a temporary password must really be replaced
        raise bad_request("password_unchanged", "Choose a different password")
    problems = validate_password_strength(body.new_password)
    if problems:
        raise bad_request("weak_password", "Password needs: " + ", ".join(problems))
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    user.failed_logins = 0
    user.totp_pending_secret_enc = None
    await revoke_all(db, user.id, "password_change")
    mail_user(bg, user, "password_changed", when=when())
    await audit(db, "auth.password_change", user, "user", user.id, request)


# --------------------------------------------------- lost authenticator
@router.post("/recovery/start", status_code=202, dependencies=[Depends(RateLimit(5, 3600, "recovery-start")), Depends(CaptchaRequired())])
async def recovery_start(body: RecoveryStartIn, db: DB, request: Request, bg: BackgroundTasks):
    """Always 202 with the same body, whether or not the account exists or can be recovered."""
    await recovery_svc.start(db, body.identifier, request, bg)
    return {"status": "sent"}


@router.post("/recovery/verify", status_code=202, dependencies=[Depends(RateLimit(10, 3600, "recovery-verify"))])
async def recovery_verify(body: RecoveryVerifyIn, db: DB, request: Request):
    await recovery_svc.verify(db, body.token, body.sms_code, body.nid_number, body.password, request)
    return {"status": "pending_admin"}


@router.post("/recovery/cancel", dependencies=[Depends(RateLimit(10, 3600, "recovery-cancel"))])
async def recovery_cancel(body: LinkTokenIn, db: DB, request: Request, bg: BackgroundTasks):
    await recovery_svc.cancel(db, body.token, request, bg)
    return {"status": "cancelled"}


@router.post("/recovery/complete", response_model=TotpSetupInfo, dependencies=[Depends(RateLimit(10, 3600, "recovery-complete"))])
async def recovery_complete(body: RecoveryCompleteIn, db: DB, request: Request):
    return await recovery_svc.complete(db, body.token, body.password, request)


@router.post("/totp/reenrol/confirm", response_model=TokenOut, dependencies=[Depends(RateLimit(10, 600, "totp-reenrol"))])
async def reenrol_confirm(body: TotpConfirmIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    return await totp_reenrol.confirm(db, body.setup_token, body.code, request, response, bg)


# --------------------------------------------------------------------- /me
def _me(user: User) -> MeOut:
    return MeOut(
        id=user.id,
        email=user_email(user),
        phone=user_phone(user),
        full_name=user.full_name,
        username=user.username,
        status=user.status.value,
        roles=user.role_names,
        must_change_password=user.must_change_password,
        kyc_deadline=user.kyc_deadline,
        profile=user.profile,  # type: ignore[arg-type]
        rating_as_seller=user.rating_as_seller,
        rating_as_buyer=user.rating_as_buyer,
        rating_count=user.rating_count,
    )


@me_router.get("", response_model=MeOut)
async def get_me(user: User = Depends(current_user_any)):
    return _me(user)


@me_router.patch("", response_model=MeOut)
async def update_me(body: ProfileUpdate, db: DB, user: CurrentUser):
    data = body.model_dump(exclude_unset=True)
    for k in ("skills", "language", "theme"):  # these have no "empty" value: null means "leave it"
        if k in data and data[k] is None:
            del data[k]
    if "username" in data:
        await accounts.set_username(db, user, data.pop("username"))
    if "full_name" in data and data["full_name"]:
        user.full_name = data.pop("full_name").strip()
    for k, v in data.items():
        setattr(user.profile, k, v)
    return _me(user)


@me_router.post("/totp/reenrol", response_model=TotpSetupInfo, dependencies=[Depends(RateLimit(5, 600, "me-reenrol"))])
async def reenrol_start(body: ReenrolStartIn, db: DB, request: Request, user: CurrentUser):
    """New authenticator while signed in: password + a current code or a backup code. Confirm with /auth/totp/reenrol/confirm."""
    return await totp_reenrol.start_signed_in(db, user, body.password, body.code, request)


@me_router.get("/sessions", response_model=list[SessionOut])
async def list_sessions(db: DB, request: Request, user: CurrentUser):
    rows = (
        await db.execute(select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)).order_by(UserSession.last_seen_at.desc()))
    ).scalars().all()
    cur = getattr(request.state, "session_id", None)
    return [SessionOut(id=s.id, device=short_device(s.user_agent or ""), ip=s.ip, created_at=s.created_at, last_seen_at=s.last_seen_at, current=s.id == cur) for s in rows]


@me_router.delete("/sessions/{session_id}", status_code=204)
async def delete_session(session_id: uuid.UUID, db: DB, request: Request, user: CurrentUser):
    s = (await db.execute(select(UserSession).where(UserSession.id == session_id, UserSession.user_id == user.id))).scalar_one_or_none()
    if s is None:  # someone else's session id looks exactly like a missing one
        raise not_found("session_not_found")
    await revoke_session(db, s.id, "user_revoked")
    await audit(db, "auth.session_revoked", user, "session", s.id, request)


@me_router.post("/sessions/revoke-all", status_code=204)
async def revoke_all_sessions(body: RevokeAllIn, db: DB, request: Request, user: CurrentUser):
    keep = getattr(request.state, "session_id", None) if body.keep_current else None
    await revoke_all(db, user.id, "user_revoked_all", keep=keep)
    await audit(db, "auth.sessions_revoked_all", user, "user", user.id, request, kept_current=keep is not None)


__all__ = ["router", "me_router", "DEVICE_COOKIE"]
