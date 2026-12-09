import uuid
from datetime import timedelta

import jwt
from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from sqlalchemy import select

from app.core import kv
from app.core.captcha import CaptchaRequired
from app.core.config import get_settings
from app.core.deps import DB, CurrentUser, MemberUser, admin_session_expired, approval_status, audit, current_user_any
from app.core.errors import bad_request, forbidden, not_found, unauthorized
from app.core.origin import same_origin
from app.core.ratelimit import RateLimit
from app.core.security import (
    decode_jwt,
    decrypt_str,
    hash_password,
    hash_token,
    new_backup_codes,
    validate_password_strength,
    verify_password,
    verify_totp,
)
from app.models import BackupCode, RefreshToken, User, UserSession
from app.models.enums import AccountType
from app.models.base import utcnow
from app.schemas.api import (
    BackupCodesOut,
    CodeIn,
    EmailClaimStartIn,
    EmailClaimVerifyIn,
    EmailOtpSendIn,
    EmailOtpSent,
    LinkTokenIn,
    LoginIn,
    LoginVerifyIn,
    MeEmailOtpSendIn,
    MeOut,
    MeTotpConfirmIn,
    MethodSetupConfirmIn,
    MethodSetupRequired,
    MethodSetupSendIn,
    MethodsOut,
    MfaRequired,
    PasswordChangeIn,
    PasswordResetIn,
    LeaveIn,
    ProfileUpdate,
    RecoveryCompleteIn,
    RecoveryStartIn,
    RecoveryVerifyIn,
    ReenrolStartIn,
    RegisterIn,
    RegistrationStarted,
    RegistrationCodeIn,
    RegistrationMethodIn,
    RemoveMethodIn,
    RevokeAllIn,
    SessionOut,
    StepUpIn,
    TokenOut,
    TotpConfirmIn,
    TotpEnrolInfo,
    TotpLoginIn,
    TotpSetupInfo,
    VerificationOverview,
)
from app.services import account_self, accounts
from app.services import recovery as recovery_svc
from app.services import registration as reg
from app.services import signin
from app.services import totp_reenrol
from app.services.accounts import token_out
from app.services.accounts import (
    DEVICE_COOKIE,
    REFRESH_COOKIE,
    short_device,
    check_account_open,
    is_locked,
    issue_session,
    lock_user,
    mail_user,
    register_failure,
    revoke_all,
    revoke_session,
    status_after_verify,
    when,
)
from app.services.common import user_email, user_phone
from app.services.verification import claims, enrolment, registry
from app.services.verification.registry import require_method

router = APIRouter(prefix="/auth", tags=["auth"])
me_router = APIRouter(prefix="/me", tags=["me"])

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
    missing = body.missing_for_type()
    if missing:  # the same 422 shape as any other missing field, so the form shows it under that field
        raise RequestValidationError([{"type": "missing", "loc": ("body", f), "msg": "Field required", "input": None} for f in missing])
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
    """Public. signup: registration token; login: mfa token (email_otp must be enrolled); password_reset: identifier,
    always the same answer. The code only ever goes to the address stored on the sign-up / account."""
    return await signin.send_email_code(db, body, request, bg)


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
    if user.totp_secret_enc is None:  # the setup it was issued for is gone (the account was finished another way)
        raise unauthorized("invalid_setup_token")
    step = verify_totp(decrypt_str(user.totp_secret_enc), body.code)  # type: ignore[arg-type]
    if step is None:
        raise bad_request("invalid_code")
    user.totp_confirmed_at = utcnow()
    user.totp_last_step = step
    await registry.enrol(db, user, "totp")
    await status_after_verify(db, user)
    codes = new_backup_codes()
    for c in codes:
        db.add(BackupCode(user_id=user.id, code_hash=hash_token(c)))
    access = await issue_session(db, user, request, response, bg)
    await audit(db, "auth.totp_confirmed", user, "user", user.id, request)
    return token_out(request, access, user, codes)


@router.post(
    "/method-setup/email-otp/send", response_model=EmailOtpSent,
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(10, 600, "method-setup-send"))],
)
async def method_setup_send(body: MethodSetupSendIn, db: DB, request: Request, bg: BackgroundTasks):
    """Public, needs the setup token /login returns (next "method_setup") to an account without any method while the
    authenticator app is switched off. Mails a code to the stored address."""
    return await enrolment.setup_send(db, body.setup_token, request, bg)


@router.post(
    "/method-setup/email-otp/confirm", response_model=TokenOut,
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(10, 600, "method-setup-confirm"))],
)
async def method_setup_confirm(body: MethodSetupConfirmIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    """Public, setup token + the mailed code: enrols Gmail OTP as the first method and signs in (like /totp/confirm)."""
    return await enrolment.setup_confirm(db, body.setup_token, body.code, request, response, bg)


# -------------------------------------------------------------------- login
@router.post("/login", response_model=MfaRequired | TotpSetupInfo | MethodSetupRequired, dependencies=[Depends(RateLimit(15, 300, "login"))])
async def login(body: LoginIn, db: DB, request: Request):
    """Public. Password, then one of the account's enrolled + enabled methods (see services/signin.py)."""
    return await signin.login(db, body, request)


@router.post("/login/verify", response_model=TokenOut, dependencies=[Depends(RateLimit(15, 300, "login-verify"))])
async def login_verify(body: LoginVerifyIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    """Public, needs the mfa token from /login. method = totp | email_otp | backup_code."""
    return await signin.login_verify(db, body, request, response, bg)


@router.post("/login/totp", response_model=TokenOut, dependencies=[Depends(RateLimit(15, 300, "login-totp"))])
async def login_totp(body: TotpLoginIn, db: DB, request: Request, response: Response, bg: BackgroundTasks):
    """Kept for old clients: /login/verify with totp (6 digits) or backup_code (anything else)."""
    verify = LoginVerifyIn(mfa_token=body.mfa_token, method=signin.legacy_totp_method(body.code), code=body.code)  # type: ignore[arg-type]
    return await signin.login_verify(db, verify, request, response, bg)


@router.post("/refresh", response_model=TokenOut, dependencies=[Depends(RateLimit(60, 300, "refresh")), Depends(same_origin)])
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
    if user.is_admin:
        # an admin's browser renews every few minutes while open: a long gap means it was closed or asleep
        s = get_settings()
        idle = session.last_seen_at <= utcnow() - timedelta(minutes=s.access_token_minutes + s.admin_idle_minutes)
        if idle or admin_session_expired(session.created_at):
            await revoke_session(db, session.id, "admin_expired" if not idle else "admin_idle")
            await db.commit()
            raise unauthorized("session_expired")
    tok.revoked_at = utcnow()
    access = await issue_session(db, user, request, response, bg, session=session)
    return TokenOut(access_token=access, must_change_password=user.must_change_password)


@router.post("/logout", status_code=204, dependencies=[Depends(same_origin)])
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
    """Forgot password: proven with any enrolled method or a backup code. Same answer for unknown accounts."""
    await signin.password_reset(db, body, request, bg)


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
    """Always 202 with the same body shape, whether or not the account exists or can be recovered. With Gmail OTP off the
    body carries a `recovery_token` (a never-stored decoy when nothing was started); with it on, the link is emailed."""
    return await recovery_svc.start(db, body.identifier, body.account_type, request, bg)


@router.post("/recovery/verify", status_code=202, dependencies=[Depends(RateLimit(10, 3600, "recovery-verify"))])
async def recovery_verify(body: RecoveryVerifyIn, db: DB, request: Request, bg: BackgroundTasks):
    await recovery_svc.verify(db, body.token, body.nid_number, body.password, request, bg)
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


# ------------------------------------------------------------ email reclaim
@router.post(
    "/email-claim/start", response_model=EmailOtpSent, status_code=202,
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(5, 3600, "email-claim-start")), Depends(CaptchaRequired())],
)
async def email_claim_start(body: EmailClaimStartIn, db: DB, request: Request, bg: BackgroundTasks):
    """Public. "This address is mine": always the same 202. A code goes out only when an account holds the address and
    has not verified it (see services/verification/claims.py)."""
    return await claims.start(db, str(body.email), body.account_type, request, bg)


@router.post(
    "/email-claim/verify",
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(10, 600, "email-claim-verify"))],
)
async def email_claim_verify(body: EmailClaimVerifyIn, db: DB, request: Request):
    """Public. The mailed code files a claim for an admin to decide; every failure is the same invalid_code."""
    return await claims.verify(db, str(body.email), body.code, body.account_type, request)


# --------------------------------------------------------------------- /me
async def _me(db, user: User) -> MeOut:
    approval = await approval_status(db, user)
    return MeOut(
        id=user.id,
        email=user_email(user),
        phone=user_phone(user),
        full_name=user.full_name,
        username=user.username,
        status=user.status.value,
        account_type=user.account_type.value,
        approval_status=approval.value if approval else None,
        must_change_password=user.must_change_password,
        kyc_deadline=user.kyc_deadline,
        email_verified=user.email_verified_at is not None,
        profile=user.profile,  # type: ignore[arg-type]
        rating_as_seller=user.rating_as_seller,
        rating_as_buyer=user.rating_as_buyer,
        rating_count=user.rating_count,
    )


@me_router.get("", response_model=MeOut)
async def get_me(db: DB, user: User = Depends(current_user_any)):
    return await _me(db, user)


@me_router.put("/avatar", response_model=MeOut, dependencies=[Depends(RateLimit(10, 600, "me-avatar"))])
async def set_avatar(file: UploadFile, db: DB, user: CurrentUser, request: Request):
    await audit(db, "profile.avatar_set", user, "user", user.id, request)
    await account_self.set_avatar(db, user, file)
    return await _me(db, user)


@me_router.delete("/avatar", response_model=MeOut, dependencies=[Depends(RateLimit(10, 600, "me-avatar"))])
async def remove_avatar(db: DB, user: CurrentUser, request: Request):
    await audit(db, "profile.avatar_remove", user, "user", user.id, request)
    await account_self.remove_avatar(db, user)
    return await _me(db, user)


@me_router.post("/deactivate", status_code=204, dependencies=[Depends(RateLimit(5, 600, "me-deactivate"))])
async def deactivate(body: LeaveIn, db: DB, user: MemberUser, request: Request, response: Response):
    await account_self.deactivate(db, user, body.password, body.proof_method, body.code, request)
    response.delete_cookie(REFRESH_COOKIE, path=f"{get_settings().api_prefix}/auth")


@me_router.post("/delete-request", status_code=204, dependencies=[Depends(RateLimit(5, 600, "me-delete-request"))])
async def delete_request(body: LeaveIn, db: DB, user: MemberUser, request: Request):
    await account_self.request_deletion(db, user, body.password, body.proof_method, body.code, request)


@me_router.patch("", response_model=MeOut)
async def update_me(body: ProfileUpdate, db: DB, user: CurrentUser, request: Request):
    data = body.model_dump(exclude_unset=True)
    if institution := data.pop("institution_id", None):
        if user.account_type != AccountType.USER:
            raise forbidden("account_type_forbidden")
        await account_self.set_institution(db, user, institution, request)
    for k in ("skills", "language", "theme"):  # these have no "empty" value: null means "leave it"
        if k in data and data[k] is None:
            del data[k]
    if "username" in data:
        await accounts.set_username(db, user, data.pop("username"))
    if "full_name" in data and data["full_name"]:
        user.full_name = data.pop("full_name").strip()
    for k, v in data.items():
        setattr(user.profile, k, v)
    return await _me(db, user)


@me_router.post("/totp/reenrol", response_model=TotpSetupInfo, dependencies=[Depends(RateLimit(5, 600, "me-reenrol"))])
async def reenrol_start(body: ReenrolStartIn, db: DB, request: Request, user: CurrentUser):
    """New authenticator while signed in: password + a current code or a backup code. Confirm with /auth/totp/reenrol/confirm."""
    return await totp_reenrol.start_signed_in(db, user, body.password, body.code, request)


# ------------------------------------------------- verification methods (security settings)
@me_router.get("/verification", response_model=VerificationOverview)
async def my_verification(db: DB, user: User = Depends(current_user_any)):
    """The caller's own methods, whether each is switched on, and how many backup codes are left. No secrets."""
    return await enrolment.overview(db, user)


@me_router.post(
    "/verification/email-otp/send", response_model=EmailOtpSent,
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(10, 600, "me-email-otp-send"))],
)
async def my_email_otp_send(body: MeEmailOtpSendIn, db: DB, request: Request, bg: BackgroundTasks, user: CurrentUser):
    """enrol: to add Gmail OTP ("Verify your email"). sensitive_action: a step-up code (Gmail OTP must be enrolled)."""
    return await enrolment.send_email_code(db, user, body.purpose, request, bg)


@me_router.post(
    "/verification/email-otp/enrol", response_model=VerificationOverview,
    dependencies=[Depends(require_method("email_otp")), Depends(RateLimit(10, 600, "me-email-otp-enrol"))],
)
async def my_email_otp_enrol(body: CodeIn, db: DB, request: Request, bg: BackgroundTasks, user: CurrentUser):
    return await enrolment.enrol_email(db, user, body.code, request, bg)


@me_router.post("/verification/totp/start", response_model=TotpSetupInfo, dependencies=[Depends(RateLimit(10, 600, "me-totp-start"))])
async def my_totp_start(body: StepUpIn, db: DB, request: Request, user: CurrentUser):
    """Add an authenticator (users without one), proven with a method they have. Confirm with /me/verification/totp/confirm."""
    return await enrolment.start_totp(db, user, body.proof_method, body.code, request)


@me_router.post("/verification/totp/confirm", response_model=BackupCodesOut, dependencies=[Depends(RateLimit(10, 600, "me-totp-confirm"))])
async def my_totp_confirm(body: MeTotpConfirmIn, db: DB, request: Request, bg: BackgroundTasks, user: CurrentUser):
    return await enrolment.confirm_totp(db, user, body.setup_token, body.code, request, bg)


@me_router.post("/verification/{method}/remove", response_model=VerificationOverview, dependencies=[Depends(RateLimit(10, 600, "me-method-remove"))])
async def my_method_remove(method: str, body: RemoveMethodIn, db: DB, request: Request, bg: BackgroundTasks, user: CurrentUser):
    """Proven with a DIFFERENT enrolled method; never the last one. No {id}: it only ever touches the caller's rows."""
    return await enrolment.remove(db, user, method, body.proof_method, body.code, request, bg)


@me_router.post("/backup-codes/regenerate", response_model=BackupCodesOut, dependencies=[Depends(RateLimit(10, 600, "me-backup-codes"))])
async def my_backup_codes_regenerate(body: StepUpIn, db: DB, request: Request, user: CurrentUser):
    """A fresh set of backup codes (authenticator users), proven with an enrolled method. The old set stops working."""
    return await enrolment.regenerate_backup_codes(db, user, body.proof_method, body.code, request)


@me_router.post("/recovery/{recovery_id}/cancel", dependencies=[Depends(RateLimit(10, 3600, "me-recovery-cancel"))])
async def my_recovery_cancel(recovery_id: uuid.UUID, db: DB, request: Request, bg: BackgroundTasks, user: CurrentUser):
    """Cancel an approved recovery of MY account (the in-app notice's button). Someone else's id looks like a missing one."""
    await recovery_svc.cancel_signed_in(db, user, recovery_id, request, bg)
    return {"status": "cancelled"}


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
