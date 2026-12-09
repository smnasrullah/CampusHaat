"""Account helpers shared by the auth, me and admin routers: lookup, lockout, sessions, devices, security emails."""
from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import BackgroundTasks, Request, Response
from sqlalchemy import exists, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.deps import audit, check_admin_ip
from app.core.errors import AppError, bad_request, forbidden
from app.core.messaging import send_email
from app.core.net import client_ip
from app.core.security import (
    blind_index,
    create_jwt,
    decrypt_str,
    hash_token,
    new_opaque_token,
    normalize_bd_phone,
    normalize_email,
    totp_uri,
)
from app.models import KnownDevice, KycSubmission, RefreshToken, User, UserSession
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType, KycStatus
from app.schemas.api import TokenOut, TotpSetupInfo
from app.services import notification_targets, templates
from app.services.common import user_email
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject

REFRESH_COOKIE = "ch_refresh"
DEVICE_COOKIE = "ch_device"


# ------------------------------------------------------------------ lookup
async def find_user(db: AsyncSession, identifier: str, account_type: AccountType) -> User | None:
    """The account of THAT type holding this email or phone. Accounts of other types are invisible here: every caller
    answers "no such account" exactly like "wrong password", so a sign-in never reveals another type's account."""
    identifier = identifier.strip()
    if "@" in identifier:
        q = select(User).where(User.account_type == account_type, User.email_idx == blind_index(normalize_email(identifier)))
    else:
        phone = normalize_bd_phone(identifier)
        if phone is None:
            return None
        q = select(User).where(User.account_type == account_type, User.phone_idx == blind_index(phone))
    return (await db.execute(q)).scalar_one_or_none()


RESERVED_USERNAMES = {"admin", "administrator", "campushaat", "support", "help", "moderator", "official", "system"}


async def set_username(db: AsyncSession, user: User, username: str | None) -> None:
    """The public handle used to invite someone. Unique; reserved names would pass for the platform itself."""
    if username is not None:
        if username in RESERVED_USERNAMES or username.startswith("campushaat"):
            raise bad_request("username_taken")
        if (await db.execute(select(User.id).where(User.username == username, User.id != user.id))).first():
            raise bad_request("username_taken")
    try:
        async with db.begin_nested():
            user.username = username
    except IntegrityError as e:
        raise bad_request("username_taken") from e


async def lock_user(db: AsyncSession, user_id: uuid.UUID) -> User:
    """Re-read the account holding its row lock (PostgreSQL) until the transaction ends. Everything that checks a
    password or a one-time code goes through this, so parallel requests cannot dodge the lockout counter or spend the
    same TOTP step / backup code twice. NO KEY UPDATE: rows that merely reference the user are not blocked."""
    stmt = select(User).where(User.id == user_id).execution_options(populate_existing=True)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update(key_share=True)
    return (await db.execute(stmt)).scalar_one()


async def require_step_up(db: AsyncSession, user: User, method: str, code: str, request: Request, action: str) -> User:
    """Step-up for a signed-in user with ANY method they enrolled and that is switched on (purpose SENSITIVE_ACTION):
    a fresh authenticator code (replay-protected) or a fresh email code. Backup codes are not accepted here.

    Method off -> 404 method_disabled; not enrolled -> 400 method_not_enrolled (the caller knows their own methods).
    Locked -> 403 invalid_code BEFORE any check, so a right code is not consumed. Wrong -> audited `action`, one strike
    on the shared lockout counter, 403 invalid_code. Email codes that can no longer succeed raise otp_expired /
    otp_attempts_exceeded. Caller contract of EmailOtpMethod.verify: lock_user -> is_locked -> verify ->
    register_failure, and nothing writes this user's email_otps rows before verify."""
    m = registry.get(method)
    user = await lock_user(db, user.id)
    if is_locked(user):
        await audit(db, action, user, "user", user.id, request, method=method)
        await db.commit()  # keep the audit row although the caller raises
        raise forbidden("invalid_code")
    if not await m.is_enrolled(db, user):
        raise bad_request("method_not_enrolled")
    subject = Subject(user=user, subject_idx=user.email_idx, email=decrypt_str(user.email_enc))
    if not await m.verify(db, subject, Purpose.SENSITIVE_ACTION, code):
        await audit(db, action, user, "user", user.id, request, method=method)
        await register_failure(db, user)  # commits the counter and the audit row
        raise forbidden("invalid_code")
    user.failed_logins = 0
    await registry.mark_used(db, user, method)
    return user


async def require_totp(db: AsyncSession, user: User, code: str, request: Request, action: str) -> User:
    """Admin step-up stays authenticator-only (an inbox is a weaker factor for the highest-privilege act)."""
    return await require_step_up(db, user, "totp", code, request, action)


async def step_up_if_admin_target(db: AsyncSession, actor: User, target: User, code: str | None, request: Request) -> None:
    """Acting on another admin account needs the actor's authenticator code (a stolen admin session alone cannot lock
    the other admins out or let a blocked one back in). No-op for any other target. Call before anything changes:
    a wrong code commits its strike and audit row."""
    if not target.is_admin:
        return
    if not code:
        raise forbidden("step_up_required")
    await require_totp(db, actor, code, request, "admin.step_up_failed")


def check_account_open(user: User) -> None:
    if user.status == AccountStatus.BLOCKED:
        raise forbidden("account_blocked", user.blocked_reason or "")
    if user.status == AccountStatus.CLOSED:
        raise forbidden("account_closed", user.blocked_reason or "")
    if user.status == AccountStatus.SUSPENDED:
        raise forbidden("account_suspended", user.blocked_reason or "")


def is_locked(user: User) -> bool:
    return bool(user.locked_until and user.locked_until > utcnow())


async def register_failure(db: AsyncSession, user: User) -> None:
    s = get_settings()
    user.failed_logins += 1
    if user.failed_logins >= s.max_failed_logins:
        user.locked_until = utcnow() + timedelta(minutes=s.lockout_minutes)
        user.failed_logins = 0
    await db.commit()  # persist the counter even though the caller raises right after


async def status_after_verify(db: AsyncSession, user: User) -> None:
    """The account proved its identity with its first method. A `user` (or admin) account -> ACTIVE: it never needs an
    NID. Delivery / shop: ACTIVE when an NID is already approved, else PENDING_KYC with a fresh deadline.
    Any other status is left alone."""
    if user.status != AccountStatus.PENDING_VERIFY:
        return
    if not user.needs_nid:
        user.status, user.kyc_deadline = AccountStatus.ACTIVE, None
        return
    approved = (
        await db.execute(select(exists().where(KycSubmission.user_id == user.id, KycSubmission.status == KycStatus.APPROVED)))
    ).scalar()
    if approved:
        user.status = AccountStatus.ACTIVE
    else:
        user.status = AccountStatus.PENDING_KYC
        user.kyc_deadline = utcnow() + timedelta(days=get_settings().kyc_grace_days)


def totp_setup_payload(user: User, secret_enc: str | None = None, purpose: str = "totp_setup", **claims: object) -> TotpSetupInfo:
    secret = decrypt_str(secret_enc or user.totp_secret_enc)  # type: ignore[arg-type]
    return TotpSetupInfo(
        setup_token=create_jwt(str(user.id), purpose, get_settings().mfa_token_minutes * 2, extra=claims or None),
        totp_uri=totp_uri(secret, user_email(user)),
        totp_secret=secret,
    )


# ------------------------------------------------------------------ emails
def mail_user(bg: BackgroundTasks, user: User, template: str, **ctx: object) -> None:
    lang = user.profile.language if user.profile else "bn"
    subject, body = templates.email(template, lang, **ctx)
    bg.add_task(send_email, user_email(user), template, subject, body, {k: str(v) for k, v in ctx.items()})


def when() -> str:
    return utcnow().strftime("%Y-%m-%d %H:%M")


async def notify_admins(db: AsyncSession, type_: str, **payload: object) -> None:
    stmt = select(User.id).where(User.account_type == AccountType.ADMIN, User.status == AccountStatus.ACTIVE)
    admin_ids = (await db.execute(stmt)).scalars().all()
    for aid in admin_ids:
        db.add(notification_targets.build(aid, type_, {k: str(v) for k, v in payload.items()}))


# ---------------------------------------------------------------- sessions
def short_device(ua: str) -> str:
    ua = ua or ""
    os_ = next((n for k, n in (("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Windows", "Windows"), ("Mac OS", "macOS"), ("Linux", "Linux")) if k in ua), "Unknown OS")
    br = next((n for k, n in (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Safari/", "Safari")) if k in ua), "Browser")
    return f"{br} on {os_}"


async def _device(db: AsyncSession, user: User, request: Request, response: Response, bg: BackgroundTasks) -> str:
    """Remember this browser; email the owner when an account signs in from a browser it has never used."""
    s = get_settings()
    raw = request.cookies.get(DEVICE_COOKIE) or ""
    if not (20 <= len(raw) <= 64):
        raw = new_opaque_token(24)
    response.set_cookie(DEVICE_COOKIE, raw, max_age=365 * 86400, httponly=True, secure=s.cookie_secure, samesite=s.cookie_samesite, path=f"{s.api_prefix}/auth")  # type: ignore[arg-type]
    device_hash = hash_token("device:" + raw)
    known = (await db.execute(select(KnownDevice).where(KnownDevice.user_id == user.id, KnownDevice.device_hash == device_hash))).scalar_one_or_none()
    if known:
        known.last_seen_at = utcnow()
        return device_hash
    had_any = (await db.execute(select(exists().where(KnownDevice.user_id == user.id)))).scalar()
    db.add(KnownDevice(user_id=user.id, device_hash=device_hash))
    if had_any:  # the very first device (sign-up) is not "new"
        ua = request.headers.get("user-agent", "")
        mail_user(bg, user, "new_device", when=when(), device=short_device(ua), ip=client_ip(request), sessions=f"{s.frontend_base_url}/app/settings/sessions")
    return device_hash


async def issue_session(
    db: AsyncSession, user: User, request: Request, response: Response, bg: BackgroundTasks, session: UserSession | None = None
) -> str:
    """New login (session=None) or refresh rotation (existing session). Returns an access JWT bound to the session.
    An admin outside ADMIN_IP_ALLOWLIST gets neither (checked only here, after both factors: the list stays private)."""
    if user.is_admin:
        try:
            check_admin_ip(request)
        except AppError:
            # both factors were right from a refused network: the strongest sign the credentials leaked. Kept (and
            # committed, with whatever the sign-in already used up) although the caller's transaction rolls back.
            await audit(db, "admin.ip_refused", user, "user", user.id, request, renewal=session is not None)
            await db.commit()
            raise
    s = get_settings()
    ua, ip = request.headers.get("user-agent", "")[:255], client_ip(request)
    if session is None:
        await _replace_browser_session(db, user, request)
        device_hash = await _device(db, user, request, response, bg)
        session = UserSession(user_id=user.id, device_hash=device_hash, ip=ip, user_agent=ua)
        db.add(session)
        await db.flush()
        user.last_login_at = utcnow()
    else:
        session.last_seen_at, session.ip, session.user_agent = utcnow(), ip, ua
    raw = new_opaque_token()
    db.add(RefreshToken(user_id=user.id, family_id=session.id, token_hash=hash_token(raw), expires_at=utcnow() + timedelta(days=s.refresh_token_days), user_agent=ua, ip=ip))
    response.set_cookie(
        REFRESH_COOKIE, raw, max_age=s.refresh_token_days * 86400, httponly=True, secure=s.cookie_secure,
        samesite=s.cookie_samesite, path=f"{s.api_prefix}/auth",  # type: ignore[arg-type]
    )
    return create_jwt(str(user.id), "access", s.access_token_minutes, extra={"sid": str(session.id)})


async def _replace_browser_session(db: AsyncSession, user: User, request: Request) -> None:
    """One signed-in account per browser: a sign-in to ANOTHER account (e.g. the same person's delivery account)
    ends the session this browser's refresh cookie belongs to. request.state.replaced_account_type tells the web app
    which account was signed out (None when nothing was replaced)."""
    request.state.replaced_account_type = None
    raw = request.cookies.get(REFRESH_COOKIE)
    if not raw:
        return
    row = (
        await db.execute(
            select(RefreshToken.family_id, User.id, User.account_type)
            .join(User, User.id == RefreshToken.user_id)
            .join(UserSession, UserSession.id == RefreshToken.family_id)
            .where(RefreshToken.token_hash == hash_token(raw), UserSession.revoked_at.is_(None))
        )
    ).first()
    if row is None or row[1] == user.id:
        return
    await revoke_session(db, row[0], "replaced_by_sign_in")
    request.state.replaced_account_type = row[2].value


def token_out(request: Request, access: str, user: User, backup_codes: list[str] | None = None) -> TokenOut:
    """The answer to every sign-in that issued a new session."""
    return TokenOut(
        access_token=access, must_change_password=user.must_change_password, backup_codes=backup_codes,
        replaced_account_type=getattr(request.state, "replaced_account_type", None),
    )


async def revoke_session(db: AsyncSession, session_id: uuid.UUID, reason: str) -> None:
    now = utcnow()
    await db.execute(update(UserSession).where(UserSession.id == session_id, UserSession.revoked_at.is_(None)).values(revoked_at=now, revoked_reason=reason))
    await db.execute(update(RefreshToken).where(RefreshToken.family_id == session_id, RefreshToken.revoked_at.is_(None)).values(revoked_at=now))


async def revoke_all(db: AsyncSession, user_id: uuid.UUID, reason: str = "revoke_all", keep: uuid.UUID | None = None) -> None:
    now = utcnow()
    q_s = update(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    q_t = update(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
    if keep is not None:
        q_s, q_t = q_s.where(UserSession.id != keep), q_t.where(RefreshToken.family_id != keep)
    await db.execute(q_s.values(revoked_at=now, revoked_reason=reason))
    await db.execute(q_t.values(revoked_at=now))
