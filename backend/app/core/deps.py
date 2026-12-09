import uuid
from datetime import datetime, timedelta
from typing import Annotated

import jwt
from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.errors import forbidden, unauthorized
from app.core.config import get_settings
from app.core.net import client_ip, ip_in
from app.core.ratelimit import check_limit
from app.core.security import decode_jwt
from app.models import AuditLog, DeliveryProfile, KycSubmission, Shop, User, UserSession
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType, ApprovalStatus, KycStatus

bearer = HTTPBearer(auto_error=False)
# scope="function": get_db commits BEFORE the response is sent. With the default ("request") the client was answered
# first, so it could read stale data right after a write, and a failed commit still looked like success.
DB = Annotated[AsyncSession, Depends(get_db, scope="function")]
# required on every money endpoint (checked by services.idempotency.begin -> stable error code, not a 422)
IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key")]

_BLOCKING = {
    AccountStatus.BLOCKED: "account_blocked",
    AccountStatus.CLOSED: "account_closed",
    AccountStatus.SUSPENDED: "account_suspended",
}


async def close_if_kyc_expired(db: AsyncSession, user: User) -> bool:
    """NID not verified in time -> account is closed (admin can reopen). Delivery and shop accounts only: a `user`
    account never needs an NID. An account whose NID is already submitted and waiting for admin is NOT closed: admin
    slowness is not the user's fault."""
    if not user.needs_nid or user.status != AccountStatus.PENDING_KYC or user.kyc_deadline is None or user.kyc_deadline > utcnow():
        return False
    waiting = (await db.execute(select(KycSubmission.id).where(KycSubmission.user_id == user.id, KycSubmission.status == KycStatus.SUBMITTED))).first()
    if waiting:
        return False
    user.status = AccountStatus.CLOSED
    db.add(AuditLog(actor_id=None, action="account.auto_closed_kyc_expired", target_type="user", target_id=str(user.id), meta={}))
    await db.commit()  # persist before the 403 is raised (get_db would roll back)
    return True


async def sweep_expired_kyc(db: AsyncSession) -> int:
    """For the scheduler: close every expired, un-submitted account. Safe to run any number of times."""
    stmt = select(User).where(
        User.account_type.in_([t for t in AccountType if t.needs_nid]), User.status == AccountStatus.PENDING_KYC, User.kyc_deadline <= utcnow()
    )
    rows = (await db.execute(stmt)).scalars().all()
    return sum([await close_if_kyc_expired(db, u) for u in rows])


async def _load_user(db: AsyncSession, creds: HTTPAuthorizationCredentials | None, request: Request) -> User:
    if creds is None:
        raise unauthorized("not_authenticated")
    user, sid = await load_session_user(db, creds.credentials)
    if user.is_admin:  # an admin token is refused outside ADMIN_IP_ALLOWLIST on every route, not only /admin
        check_admin_ip(request)
    request.state.session_id = sid
    return user


def admin_session_expired(session_created_at: datetime) -> bool:
    """An admin signs in again after ADMIN_SESSION_HOURS, however active the session was."""
    return session_created_at <= utcnow() - timedelta(hours=get_settings().admin_session_hours)


async def load_session_user(db: AsyncSession, token: str) -> tuple[User, uuid.UUID]:
    """The user of a live session for this access token, or 401 / 403. Used by HTTP routes and the WebSocket."""
    try:
        data = decode_jwt(token, "access")
        uid, sid = uuid.UUID(data["sub"]), uuid.UUID(data["sid"])
    except (jwt.PyJWTError, ValueError, KeyError) as e:
        raise unauthorized("invalid_token") from e
    # a revoked session (logout, "log out that device", password change...) stops working at once
    session = (await db.execute(select(UserSession).where(UserSession.id == sid))).scalar_one_or_none()
    if session is None or session.user_id != uid or session.revoked_at is not None:
        raise unauthorized("session_revoked")
    user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    if user is None:
        raise unauthorized("invalid_token")
    if user.is_admin and admin_session_expired(session.created_at):
        raise unauthorized("session_expired")
    await close_if_kyc_expired(db, user)
    if user.status in _BLOCKING:
        raise forbidden(_BLOCKING[user.status])
    if user.status == AccountStatus.PENDING_VERIFY:
        raise forbidden("verification_required")
    return user, sid


async def session_still_valid(db: AsyncSession, user_id: uuid.UUID, session_id: uuid.UUID) -> bool:
    """For long-lived connections: the login was not revoked and the account may still use the app."""
    row = (
        await db.execute(
            select(User.status, User.must_change_password, User.account_type, UserSession.created_at)
            .join(UserSession, UserSession.user_id == User.id)
            .where(User.id == user_id, UserSession.id == session_id, UserSession.revoked_at.is_(None))
        )
    ).first()
    if row is None or row[0] in _BLOCKING or row[0] == AccountStatus.PENDING_VERIFY or row[1]:
        return False
    return not (row[2] == AccountType.ADMIN and admin_session_expired(row[3]))


async def current_user_any(db: DB, request: Request, creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> User:
    """Any signed-in user, even if a password change is pending (used by /me and change-password).
    Sets request.state.session_id to the caller's session."""
    return await _load_user(db, creds, request)


async def current_user(user: User = Depends(current_user_any)) -> User:
    if user.must_change_password:
        raise forbidden("password_change_required")
    return user


async def active_user(user: User = Depends(current_user)) -> User:
    """Signed-in AND ready to act: a `user` account once verified; a delivery / shop account once its NID was approved."""
    if user.status != AccountStatus.ACTIVE:
        raise forbidden("kyc_required", "Your NID must be verified by admin first.")
    return user


_APPROVAL_ERRORS = {
    ApprovalStatus.PENDING: "application_pending",
    ApprovalStatus.REJECTED: "application_rejected",
    ApprovalStatus.SUSPENDED: "application_suspended",
}


async def approval_status(db: AsyncSession, user: User) -> ApprovalStatus | None:
    """The admin decision on a delivery / shop account (None for the other types)."""
    if user.account_type == AccountType.DELIVERY:
        return (await db.execute(select(DeliveryProfile.approval_status).where(DeliveryProfile.user_id == user.id))).scalar_one_or_none() or ApprovalStatus.PENDING
    if user.account_type == AccountType.SHOP:
        return (await db.execute(select(Shop.approval_status).where(Shop.owner_id == user.id))).scalar_one_or_none() or ApprovalStatus.PENDING
    return None


def require_account_type(*types: AccountType, approved: bool = False):
    """The caller's account is one of `types` (else 403 account_type_forbidden), ACTIVE (else kyc_required) and, with
    approved=True, a delivery / shop account the admin approved (else application_pending / _rejected / _suspended)."""

    async def dep(db: DB, user: User = Depends(current_user)) -> User:
        if user.account_type not in types:
            raise forbidden("account_type_forbidden", "This account type cannot do that.")
        if user.status != AccountStatus.ACTIVE:
            raise forbidden("kyc_required", "Your NID must be verified by admin first.")
        if approved:
            status = await approval_status(db, user)
            if status is not None and status != ApprovalStatus.APPROVED:
                raise forbidden(_APPROVAL_ERRORS[status])
        return user

    return dep


async def optional_user(db: DB, request: Request, creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> User | None:
    """For pages a guest may open too: None without a token. A token that is sent must still be good (401 makes the
    web app refresh it, rather than quietly showing a member the guest page). An account that still has to change its
    password gets the guest answer."""
    if creds is None:
        return None
    user = await _load_user(db, creds, request)
    return None if user.must_change_password else user


OptionalUser = Annotated[User | None, Depends(optional_user)]
CurrentUser = Annotated[User, Depends(current_user)]
ActiveUser = Annotated[User, Depends(active_user)]
# what each account type may do (docs/09 "Account types"): buy, jobs, contracts -> user; sell -> user or approved shop;
# deliver -> approved delivery; admin console -> admin. Chat and the account's own settings stay CurrentUser.
MemberUser = Annotated[User, Depends(require_account_type(AccountType.USER))]
SellerUser = Annotated[User, Depends(require_account_type(AccountType.USER, AccountType.SHOP, approved=True))]
CourierUser = Annotated[User, Depends(require_account_type(AccountType.DELIVERY, approved=True))]
ShopUser = Annotated[User, Depends(require_account_type(AccountType.SHOP, approved=True))]
# a shop account whatever the admin's decision: reading its own counter, so accepted orders can still be finished
ShopAccount = Annotated[User, Depends(require_account_type(AccountType.SHOP))]


def check_admin_ip(request: Request) -> None:
    """ADMIN_IP_ALLOWLIST set: an admin works only from those addresses (empty list = any address)."""
    cidrs = get_settings().admin_ip_allowlist
    if cidrs and not ip_in(client_ip(request), cidrs):
        raise forbidden("admin_ip_not_allowed", "Admin accounts cannot be used from this network.")


async def admin_user(request: Request, user: User = Depends(require_account_type(AccountType.ADMIN))) -> User:
    """An admin, from an allowed address, within the per-admin request limit."""
    check_admin_ip(request)
    await check_limit("admin", user.id.hex, get_settings().admin_requests_per_minute, 60)
    return user


AdminUser = Annotated[User, Depends(admin_user)]


async def admin_export_user(user: AdminUser) -> User:
    """An admin downloading a CSV export: a tighter limit of its own."""
    await check_limit("admin_export", user.id.hex, get_settings().admin_exports_per_hour, 3600)
    return user


async def admin_pii_user(user: AdminUser) -> User:
    """An admin opening personal data (NID number or images, reported messages, verification details)."""
    await check_limit("admin_pii", user.id.hex, get_settings().admin_pii_reads_per_hour, 3600)
    return user


AdminExportUser = Annotated[User, Depends(admin_export_user)]
AdminPiiUser = Annotated[User, Depends(admin_pii_user)]


async def audit(
    db: AsyncSession,
    action: str,
    actor: User | uuid.UUID | None = None,
    target_type: str | None = None,
    target_id: object | None = None,
    request: Request | None = None,
    **meta: object,
) -> None:
    actor_id = actor.id if isinstance(actor, User) else actor
    db.add(
        AuditLog(
            actor_id=actor_id,
            action=action,
            target_type=target_type,
            target_id=str(target_id) if target_id is not None else None,
            ip=client_ip(request) if request else None,
            user_agent=(request.headers.get("user-agent", "")[:255] if request else None),
            meta={k: (str(v) if not isinstance(v, (int, float, bool, type(None))) else v) for k, v in meta.items()},
        )
    )
