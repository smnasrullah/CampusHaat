"""In-app notification list, per-user email / push preferences, browser push subscriptions.
Everything here is scoped to the signed-in user: a notification id of someone else answers exactly like an unknown one."""
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import and_, func, or_, select

from app.core.config import get_settings
from app.core.deps import DB, CurrentUser
from app.core.errors import bad_request
from app.core.ratelimit import RateLimit
from app.models import Notification, User
from app.schemas.api import (
    NotificationCountOut,
    NotificationOpenOut,
    NotificationOut,
    PreferencesIn,
    PreferencesOut,
    PushConfigOut,
    PushSubscriptionIn,
    PushUnsubscribeIn,
)
from app.services import notification_targets as targets
from app.services import notifications

router = APIRouter(prefix="/notifications", tags=["notifications"])
_READS = Depends(RateLimit(240, 60, scope="notifications_read"))
_WRITES = Depends(RateLimit(120, 60, scope="notifications_write"))


def _out(n: Notification, user: User) -> NotificationOut:
    return NotificationOut(
        id=n.id, type=n.type, title_key=f"notice.{n.type}", body_key=None, payload=n.payload or {},
        target={"kind": n.target_kind, "id": n.target_id, "route": targets.route_of(n.target_kind, n.target_id, user.account_type)},
        read=n.read_at is not None, read_at=n.read_at, created_at=n.created_at,
    )


def _cursor(before: str | None) -> tuple[datetime, uuid.UUID] | None:
    """"<created_at ISO>|<id>" of the last row the client has: the next page starts after it."""
    if not before:
        return None
    try:
        at, _, nid = before.partition("|")
        return datetime.fromisoformat(at), uuid.UUID(nid)
    except ValueError as e:
        raise bad_request("invalid_cursor") from e


@router.get("", response_model=list[NotificationOut], dependencies=[_READS])
async def my_notifications(db: DB, user: CurrentUser, unread: bool = False, limit: int = Query(default=30, ge=1, le=100),
                           before: str | None = Query(default=None, max_length=80)):
    N = Notification
    stmt = select(N).where(N.user_id == user.id).order_by(N.created_at.desc(), N.id.desc()).limit(limit)
    if unread:
        stmt = stmt.where(N.read_at.is_(None))
    if (c := _cursor(before)) is not None:
        stmt = stmt.where(or_(N.created_at < c[0], and_(N.created_at == c[0], N.id < c[1])))
    return [_out(n, user) for n in (await db.execute(stmt)).scalars()]


@router.get("/unread-count", response_model=NotificationCountOut, dependencies=[_READS])
async def unread_count(db: DB, user: CurrentUser):
    n = (await db.execute(select(func.count()).select_from(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None)))).scalar_one()
    return {"count": n}


@router.post("/read-all", status_code=204, dependencies=[_WRITES])
async def read_all(db: DB, user: CurrentUser):
    await notifications.read_all(db, user.id)


@router.patch("/{notification_id}/read", status_code=204, dependencies=[_WRITES])
async def mark_read(notification_id: uuid.UUID, db: DB, user: CurrentUser):
    await notifications.mark_read(db, user.id, notification_id)


@router.post("/{notification_id}/open", response_model=NotificationOpenOut, dependencies=[_WRITES])
async def open_notification(notification_id: uuid.UUID, db: DB, user: CurrentUser):
    """Marks it read and returns the route; 410 `notification_target_gone` if the target is gone or not visible any more."""
    return {"route": await notifications.open_target(db, user, notification_id)}


@router.delete("/{notification_id}", status_code=204, dependencies=[_WRITES])
async def delete_one(notification_id: uuid.UUID, db: DB, user: CurrentUser):
    await notifications.remove(db, user.id, notification_id)


@router.delete("", status_code=204, dependencies=[_WRITES])
async def clear(db: DB, user: CurrentUser):
    await notifications.remove(db, user.id)


@router.get("/preferences", response_model=PreferencesOut)
async def get_preferences(db: DB, user: CurrentUser):
    return {"preferences": await notifications.get_preferences(db, user.id)}


@router.patch("/preferences", response_model=PreferencesOut)
async def update_preferences(body: PreferencesIn, db: DB, user: CurrentUser):
    prefs = await notifications.update_preferences(db, user.id, body.preferences)
    await db.commit()
    return {"preferences": prefs}


@router.get("/push/config", response_model=PushConfigOut)
async def push_config(user: CurrentUser):
    s = get_settings()
    enabled = s.push_backend != "disabled"
    return PushConfigOut(enabled=enabled, public_key=s.vapid_public_key if enabled else None)


@router.post("/push/subscriptions", status_code=204, dependencies=[Depends(RateLimit(30, 60, scope="push_subscribe"))])
async def subscribe(body: PushSubscriptionIn, db: DB, user: CurrentUser, request: Request):
    await notifications.subscribe(db, user.id, request.state.session_id, body.endpoint, body.keys.p256dh, body.keys.auth)
    await db.commit()


@router.post("/push/unsubscribe", status_code=204)
async def unsubscribe(body: PushUnsubscribeIn, db: DB, user: CurrentUser):
    await notifications.unsubscribe(db, user.id, body.endpoint)
    await db.commit()
