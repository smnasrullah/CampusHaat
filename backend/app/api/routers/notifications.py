"""In-app notification list, per-user email / push preferences, browser push subscriptions.
Everything here is scoped to the signed-in user; there are no ids of other people's records."""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.core.config import get_settings
from app.core.deps import DB, CurrentUser
from app.core.ratelimit import RateLimit
from app.models import Notification
from app.schemas.api import PreferencesIn, PreferencesOut, PushConfigOut, PushSubscriptionIn, PushUnsubscribeIn
from app.services import notifications

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("")
async def my_notifications(db: DB, user: CurrentUser, unread: bool = False, limit: int = Query(default=50, le=100)):
    stmt = select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc()).limit(limit)
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    return [{"id": str(n.id), "type": n.type, "payload": n.payload, "read": n.read_at is not None, "created_at": n.created_at} for n in (await db.execute(stmt)).scalars()]


@router.post("/read-all", status_code=204)
async def read_all(db: DB, user: CurrentUser):
    await notifications.read_all(db, user.id)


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
