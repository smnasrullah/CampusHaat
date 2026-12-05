import uuid
from typing import Annotated

import jwt
from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.errors import forbidden, unauthorized
from app.core.net import client_ip
from app.core.security import decode_jwt
from app.models import AuditLog, KycSubmission, User, UserSession
from app.models.base import utcnow
from app.models.enums import AccountStatus, KycStatus, Role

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
    """NID not verified in time -> account is closed (admin can reopen).
    An account whose NID is already submitted and waiting for admin is NOT closed: admin slowness is not the user's fault."""
    if user.status != AccountStatus.PENDING_KYC or user.kyc_deadline is None or user.kyc_deadline > utcnow():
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
    rows = (await db.execute(select(User).where(User.status == AccountStatus.PENDING_KYC, User.kyc_deadline <= utcnow()))).scalars().all()
    return sum([await close_if_kyc_expired(db, u) for u in rows])


async def _load_user(db: AsyncSession, creds: HTTPAuthorizationCredentials | None, request: Request) -> User:
    if creds is None:
        raise unauthorized("not_authenticated")
    user, sid = await load_session_user(db, creds.credentials)
    request.state.session_id = sid
    return user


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
            select(User.status, User.must_change_password)
            .join(UserSession, UserSession.user_id == User.id)
            .where(User.id == user_id, UserSession.id == session_id, UserSession.revoked_at.is_(None))
        )
    ).first()
    return row is not None and row[0] not in _BLOCKING and row[0] != AccountStatus.PENDING_VERIFY and not row[1]


async def current_user_any(db: DB, request: Request, creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> User:
    """Any signed-in user, even if a password change is pending (used by /me and change-password).
    Sets request.state.session_id to the caller's session."""
    return await _load_user(db, creds, request)


async def current_user(user: User = Depends(current_user_any)) -> User:
    if user.must_change_password:
        raise forbidden("password_change_required")
    return user


async def active_user(user: User = Depends(current_user)) -> User:
    """Signed-in AND admin-verified (NID approved). Needed for any money / posting action."""
    if user.status != AccountStatus.ACTIVE:
        raise forbidden("kyc_required", "Your NID must be verified by admin first.")
    return user


def require_role(*roles: Role):
    async def dep(user: User = Depends(active_user)) -> User:
        if not any(user.has_role(r) for r in roles):
            raise forbidden("role_required", f"Requires role: {', '.join(r.value for r in roles)}")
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
AdminUser = Annotated[User, Depends(require_role(Role.ADMIN))]
CourierUser = Annotated[User, Depends(require_role(Role.DELIVERY))]
ShopUser = Annotated[User, Depends(require_role(Role.SHOP))]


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
