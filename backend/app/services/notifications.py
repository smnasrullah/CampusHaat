"""Notifications: always stored in-app; email and browser push go through an outbox.

`notify()` writes the notification and, for the events users care about, one `NotificationDelivery` per channel in the
SAME transaction. The worker (scripts/deliver_notifications.py) sends them, checking preferences at send time, with
retry and backoff. Delivery is at-least-once: a crash between sending and marking can repeat one message.

Chat messages never mail one by one: unread ones are summed into a digest (`plan_message_digests`).
Nothing sent outside the app contains message text, names, phone numbers or other PII.
"""
from __future__ import annotations

import base64
import binascii
import logging
import uuid
from datetime import timedelta
from urllib.parse import urlsplit

from sqlalchemy import delete, distinct, exists, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core import events, kv, messaging, webpush
from app.core.config import get_settings
from app.core.errors import bad_request, not_found
from app.core.security import blind_index, decrypt_str, encrypt_str
from app.models import (
    Conversation,
    ConversationMember,
    Message,
    Notification,
    NotificationDelivery,
    NotificationPreference,
    PushSubscription,
    User,
    UserBlock,
    UserSession,
)
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType, DeliveryChannel, DeliveryStatus, NotifyEvent, RequestState
from app.services import notification_targets, templates

log = logging.getLogger("campushaat.notifications")

# notification type -> the preference that governs its email / push. Other types are in-app only.
EVENT_OF = {
    "delivery_offer": NotifyEvent.OFFER_NEW,
    "offer_selected": NotifyEvent.OFFER_SELECTED,
    "fee_verified": NotifyEvent.FEE_VERIFIED,
    "pickup_ready": NotifyEvent.FEE_VERIFIED,
    "courier_request": NotifyEvent.NEW_REQUEST,
    "order_delivered": NotifyEvent.DELIVERED,
    "kyc_approved": NotifyEvent.KYC,
    "kyc_rejected": NotifyEvent.KYC,
    "job_invite": NotifyEvent.INVITE,
}
RETRY_MINUTES = (1, 5, 30, 120)  # then the delivery is FAILED
LEASE = timedelta(minutes=5)  # a claimed delivery comes back if the worker dies while sending
DIGEST_MAX_AGE = timedelta(days=7)
KEEP_DAYS = 30
MAX_SUBSCRIPTIONS = 10  # per user; the oldest is dropped
_PUSH_ONLY = {NotifyEvent.NEW_REQUEST}  # worth a buzz, never an inbox full of mail
_IN_APP_ONLY = {"title"}  # free text written by another user: shown in the app, never mailed or pushed
_OFF_ACCOUNT = {AccountStatus.BLOCKED, AccountStatus.SUSPENDED, AccountStatus.CLOSED, AccountStatus.DEACTIVATED}


# ------------------------------------------------------------------ in-app
async def notify(db: AsyncSession, user_id: uuid.UUID, type_: str, *, target: tuple[str, uuid.UUID | None] | None = None, **payload: object) -> None:
    """In-app notification (+ email / push for the events in EVENT_OF). `target` overrides where it leads
    (default: notification_targets.target_for); only kinds of the target registry are accepted."""
    data = {k: str(v) for k, v in payload.items()}
    external = {k: v for k, v in data.items() if k not in _IN_APP_ONLY}
    if type_ == "delivery_offer":  # a courier editing an offer, or five couriers bidding: one unread notice per order
        unread = (await db.execute(select(Notification).where(Notification.user_id == user_id, Notification.type == type_, Notification.read_at.is_(None)))).scalars()
        old = next((n for n in unread if n.payload.get("order_id") == data.get("order_id")), None)
        if old is not None:
            old.created_at = utcnow()
            events.queue(db, [user_id], {"type": "notification", "kind": type_})
            return
    note = notification_targets.build(user_id, type_, data, target)
    db.add(note)
    event = EVENT_OF.get(type_)
    if event:
        await db.flush()  # the delivery rows reference the notification
        for channel in DeliveryChannel:
            if event in _PUSH_ONLY and channel != DeliveryChannel.PUSH:
                continue
            db.add(NotificationDelivery(user_id=user_id, notification_id=note.id, event=event, kind=type_, channel=channel, params=external))
    events.queue(db, [user_id], {"type": "notification", "kind": type_})


async def read_all(db: AsyncSession, user_id: uuid.UUID) -> None:
    for n in (await db.execute(select(Notification).where(Notification.user_id == user_id, Notification.read_at.is_(None)))).scalars():
        n.read_at = utcnow()
    _changed(db, user_id)


async def mine(db: AsyncSession, user_id: uuid.UUID, notification_id: uuid.UUID) -> Notification:
    """The person's own notification. Someone else's id answers exactly like an unknown one."""
    n = (await db.execute(select(Notification).where(Notification.id == notification_id, Notification.user_id == user_id))).scalar_one_or_none()
    if n is None:
        raise not_found("notification_not_found")
    return n


def _changed(db: AsyncSession, user_id: uuid.UUID) -> None:
    """The person's other tabs and devices refresh their badge and list."""
    events.queue(db, [user_id], {"type": "notification", "kind": "read"})


async def mark_read(db: AsyncSession, user_id: uuid.UUID, notification_id: uuid.UUID) -> Notification:
    n = await mine(db, user_id, notification_id)
    if n.read_at is None:
        n.read_at = utcnow()
        _changed(db, user_id)
    return n


async def open_target(db: AsyncSession, user: User, notification_id: uuid.UUID) -> str | None:
    """Mark read and say where to go, after checking the reader may still see the target. None: it is gone or the
    reader lost access (an ordinary answer, not an error: the app shows "no longer available"; the read mark stays)."""
    n = await mark_read(db, user.id, notification_id)
    return await notification_targets.resolve(db, n, user)


async def remove(db: AsyncSession, user_id: uuid.UUID, notification_id: uuid.UUID | None = None) -> None:
    """Delete one of the person's notifications, or all of them. An email / push still queued for it is sent anyway:
    the delivery row is detached first instead of being deleted with it (ON DELETE CASCADE)."""
    ids = select(Notification.id).where(Notification.user_id == user_id)
    if notification_id is not None:
        ids = ids.where(Notification.id == (await mine(db, user_id, notification_id)).id)
    await db.execute(update(NotificationDelivery).where(NotificationDelivery.notification_id.in_(ids)).values(notification_id=None))
    await db.execute(delete(Notification).where(Notification.id.in_(ids)))
    _changed(db, user_id)


# ------------------------------------------------------------- preferences
def _effective(stored: dict | None) -> dict[str, dict[str, bool]]:
    stored = stored or {}
    return {e.value: {c.value: bool(stored.get(e.value, {}).get(c.value, True)) for c in DeliveryChannel} for e in NotifyEvent}


async def _preference_row(db: AsyncSession, user_id: uuid.UUID) -> NotificationPreference | None:
    return (await db.execute(select(NotificationPreference).where(NotificationPreference.user_id == user_id))).scalar_one_or_none()


async def get_preferences(db: AsyncSession, user_id: uuid.UUID) -> dict[str, dict[str, bool]]:
    row = await _preference_row(db, user_id)
    return _effective(row.channels if row else None)


async def update_preferences(db: AsyncSession, user_id: uuid.UUID, changes: dict[NotifyEvent, dict[DeliveryChannel, bool]]) -> dict[str, dict[str, bool]]:
    row = await _preference_row(db, user_id)
    if row is None:
        row = NotificationPreference(user_id=user_id, channels={})
        db.add(row)
    merged = {k: dict(v) for k, v in (row.channels or {}).items()}
    for event, channels in changes.items():
        for channel, on in channels.items():
            merged.setdefault(event.value, {})[channel.value] = on
    row.channels = merged  # a new object, so SQLAlchemy sees the change
    return _effective(merged)


# ------------------------------------------------------- push subscriptions
def check_endpoint(url: str) -> str:
    """Only https URLs of known browser push services: the server will POST to this address."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError as e:
        raise bad_request("invalid_push_subscription") from e
    host = (parts.hostname or "").lower()
    allowed = any(host.endswith(h) if h.startswith(".") else host == h for h in get_settings().push_allowed_hosts)
    if parts.scheme != "https" or not allowed or port not in (None, 443) or parts.username or parts.password or "\\" in url or any(c.isspace() for c in url):
        raise bad_request("invalid_push_subscription")
    return url


def _check_key(value: str, length: int) -> str:
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except (binascii.Error, ValueError) as e:
        raise bad_request("invalid_push_subscription") from e
    if len(raw) != length:
        raise bad_request("invalid_push_subscription")
    return value


async def subscribe(db: AsyncSession, user_id: uuid.UUID, session_id: uuid.UUID, endpoint: str, p256dh: str, auth: str) -> None:
    if get_settings().push_backend == "disabled":
        raise bad_request("push_disabled")
    check_endpoint(endpoint)
    _check_key(p256dh, 65)
    _check_key(auth, 16)
    idx = blind_index("push:" + endpoint)
    row = (await db.execute(select(PushSubscription).where(PushSubscription.endpoint_idx == idx))).scalar_one_or_none()
    if row is None:
        mine = (await db.execute(select(PushSubscription).where(PushSubscription.user_id == user_id).order_by(PushSubscription.created_at))).scalars().all()
        for old in mine[: max(0, len(mine) - MAX_SUBSCRIPTIONS + 1)]:
            await db.delete(old)
        row = PushSubscription(endpoint_idx=idx)
        db.add(row)
    # the same browser signed in as someone else: the device now belongs to that account only
    row.user_id, row.session_id = user_id, session_id
    row.endpoint_enc, row.p256dh_enc, row.auth_enc = encrypt_str(endpoint), encrypt_str(p256dh), encrypt_str(auth)


async def unsubscribe(db: AsyncSession, user_id: uuid.UUID, endpoint: str) -> None:
    await db.execute(delete(PushSubscription).where(PushSubscription.user_id == user_id, PushSubscription.endpoint_idx == blind_index("push:" + endpoint)))


# ------------------------------------------------------------ message digest
async def plan_message_digests(db: AsyncSession, limit: int = 500) -> int:
    """Queue at most one email and one push per user for chat messages still unread after the delay. A message is
    covered by one digest only; a channel waits its interval before the next one. Commits."""
    lock = "lock:message_digest"
    if not await kv.get_kv().set_nx(lock, "1", 60):  # another worker is planning right now
        return 0
    try:
        s, now, planned = get_settings(), utcnow(), 0
        P = NotificationPreference
        windows = {
            DeliveryChannel.PUSH: (s.push_digest_delay_minutes, s.push_digest_interval_minutes, P.push_digest_at, P.push_digest_until),
            DeliveryChannel.EMAIL: (s.email_digest_delay_minutes, s.email_digest_interval_minutes, P.email_digest_at, P.email_digest_until),
        }
        M = ConversationMember
        for channel, (delay, interval, at, until) in windows.items():
            cutoff = now - timedelta(minutes=delay)
            stmt = (
                select(M.user_id, func.count(Message.id), func.count(distinct(Message.conversation_id)))
                .join(Message, Message.conversation_id == M.conversation_id)
                .join(Conversation, Conversation.id == M.conversation_id)
                .outerjoin(P, P.user_id == M.user_id)
                .where(
                    Message.is_system.is_(False),  # order events already notify on their own
                    *_chat_unread(M),
                    Message.created_at <= cutoff,
                    Message.created_at > now - DIGEST_MAX_AGE,
                    or_(M.visible_from.is_(None), Message.created_at >= M.visible_from),
                    or_(at.is_(None), at <= now - timedelta(minutes=interval)),
                    or_(until.is_(None), Message.created_at > until),
                    ~exists().where(UserBlock.blocker_id == M.user_id, UserBlock.blocked_id == Message.sender_id),
                )
                .group_by(M.user_id)
                .limit(limit)
            )
            for user_id, count, conversations in (await db.execute(stmt)).all():
                row = await _preference_row(db, user_id)
                if row is None:
                    row = NotificationPreference(user_id=user_id, channels={})
                    db.add(row)
                setattr(row, f"{channel.value}_digest_at", now)
                setattr(row, f"{channel.value}_digest_until", cutoff)
                db.add(NotificationDelivery(user_id=user_id, event=NotifyEvent.MESSAGE, kind="message_digest", channel=channel, params={"count": count, "conversations": conversations}))
                planned += 1
            await db.flush()
        await db.commit()
        return planned
    finally:
        await kv.get_kv().delete(lock)


# ----------------------------------------------------------------- sending
def link_for(kind: str, params: dict, account_type: AccountType | None = None) -> str:
    """Path inside the web app that a notification opens."""
    if kind == "courier_request":
        return "/delivery/requests"
    if account_type == AccountType.DELIVERY and params.get("order_id"):
        return f"/delivery/jobs/{params['order_id']}"
    if kind == "message_digest":
        return "/app/messages"
    if kind.startswith("kyc_"):
        return "/app/kyc"
    if params.get("contract_id"):
        return f"/app/contracts/{params['contract_id']}"
    if params.get("posting_id"):
        return f"/jobs/{params['posting_id']}"
    order_id = params.get("order_id")
    if not order_id:
        return "/app"
    return f"/app/orders/{order_id}"


def _chat_unread(M) -> list:
    """Unread for digests, as the chat counts it (services/chat.unread_counts): by seq, not removed, not my own, and
    never a message request I received or a chat I muted (a stranger must not be able to make us email someone)."""
    return [
        Message.sender_id != M.user_id,
        Message.seq > M.last_read_seq,
        Message.deleted_at.is_(None),
        or_(M.muted_until.is_(None), M.muted_until <= utcnow()),
        Conversation.request_state.in_((RequestState.NONE, RequestState.ACCEPTED)),
    ]


async def _unread_total(db: AsyncSession, user_id: uuid.UUID) -> int:
    M = ConversationMember
    return (
        await db.execute(
            select(func.count(Message.id))
            .select_from(M)
            .join(Message, Message.conversation_id == M.conversation_id)
            .join(Conversation, Conversation.id == M.conversation_id)
            .where(M.user_id == user_id, Message.is_system.is_(False), *_chat_unread(M))
        )
    ).scalar_one()


async def _send_email(db: AsyncSession, d: NotificationDelivery, user: User, lang: str) -> DeliveryStatus:
    s = get_settings()
    if d.attempts == 1:
        day = utcnow().strftime("%Y%m%d")
        if await kv.get_kv().incr(f"notif_mail:{user.id.hex}:{day}", 86400) > s.notification_emails_per_user_per_day:
            return DeliveryStatus.SKIPPED
    base = s.frontend_base_url.rstrip("/")
    subject, body = templates.notification_email(d.kind, lang, base + link_for(d.kind, d.params, user.account_type), f"{base}/app/settings/notifications", **d.params)
    await messaging.deliver_email(decrypt_str(user.email_enc), d.kind, subject, body)
    return DeliveryStatus.SENT


async def _send_push(db: AsyncSession, d: NotificationDelivery, user: User, lang: str) -> DeliveryStatus:
    s = get_settings()
    if s.push_backend == "disabled":
        return DeliveryStatus.SKIPPED
    rows = (
        await db.execute(
            select(PushSubscription, UserSession.revoked_at, UserSession.last_seen_at)
            .join(UserSession, UserSession.id == PushSubscription.session_id)
            .where(PushSubscription.user_id == user.id)
        )
    ).all()
    live = []
    for sub, revoked_at, last_seen_at in rows:
        # logged out, or the login expired: this device is no longer the user's
        if revoked_at is not None or last_seen_at < utcnow() - timedelta(days=s.refresh_token_days):
            await db.delete(sub)
        else:
            live.append(sub)
    title, body = templates.notification_text(d.kind, lang, **d.params)
    payload = {"title": title, "body": body, "url": link_for(d.kind, d.params, user.account_type), "tag": f"{d.kind}:{d.params.get('order_id') or d.params.get('posting_id', '')}"}
    sent, errors = 0, []
    for sub in live:
        try:
            await webpush.send_push(decrypt_str(sub.endpoint_enc), decrypt_str(sub.p256dh_enc), decrypt_str(sub.auth_enc), payload)
            sent += 1
        except webpush.PushGone:
            await db.delete(sub)
        except webpush.PushError as e:
            errors.append(str(e))
    if sent:
        return DeliveryStatus.SENT
    if errors:
        raise webpush.PushError(errors[0])
    return DeliveryStatus.SKIPPED


async def _deliver(db: AsyncSession, d: NotificationDelivery) -> DeliveryStatus:
    user = (await db.execute(select(User).where(User.id == d.user_id))).scalar_one_or_none()
    # a closed account still hears its NID result (rejection is why it was closed)
    if user is None or (user.status in _OFF_ACCOUNT and d.event != NotifyEvent.KYC):
        return DeliveryStatus.SKIPPED
    if not (await get_preferences(db, user.id))[d.event.value][d.channel.value]:
        return DeliveryStatus.SKIPPED
    if d.event == NotifyEvent.MESSAGE and not await _unread_total(db, user.id):
        return DeliveryStatus.SKIPPED  # read in the meantime
    lang = user.profile.language if user.profile else "bn"
    send = _send_email if d.channel == DeliveryChannel.EMAIL else _send_push
    return await send(db, d, user, lang)


async def deliver_due(factory: async_sessionmaker[AsyncSession], limit: int = 50) -> dict[str, int]:
    """Send what is due. Safe with several workers: rows are claimed with SKIP LOCKED (PostgreSQL) and a lease."""
    async with factory() as db:
        stmt = (
            select(NotificationDelivery)
            .where(NotificationDelivery.status == DeliveryStatus.PENDING, NotificationDelivery.next_attempt_at <= utcnow())
            .order_by(NotificationDelivery.next_attempt_at)
            .limit(limit)
        )
        if db.bind is not None and db.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update(skip_locked=True)
        claimed = (await db.execute(stmt)).scalars().all()
        for d in claimed:
            d.attempts += 1
            d.next_attempt_at = utcnow() + LEASE
        await db.commit()
        ids = [d.id for d in claimed]

    counts = {s.value: 0 for s in DeliveryStatus}
    for delivery_id in ids:
        async with factory() as db:
            d = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.id == delivery_id))).scalar_one()
            try:
                status = await _deliver(db, d)
            except Exception as e:  # noqa: BLE001 - one bad delivery must not stop the rest; no PII in the log
                log.warning("delivery %s %s/%s attempt %s failed: %s", d.id, d.kind, d.channel.value, d.attempts, type(e).__name__)
                if d.attempts > len(RETRY_MINUTES):
                    status = DeliveryStatus.FAILED
                else:
                    status = DeliveryStatus.PENDING
                    d.next_attempt_at = utcnow() + timedelta(minutes=RETRY_MINUTES[d.attempts - 1])
            d.status = status
            if status == DeliveryStatus.SENT:
                d.sent_at = utcnow()
            counts[status.value] += 1
            await db.commit()
    return counts


async def purge_old_deliveries(db: AsyncSession) -> None:
    await db.execute(
        delete(NotificationDelivery).where(NotificationDelivery.status != DeliveryStatus.PENDING, NotificationDelivery.created_at < utcnow() - timedelta(days=KEEP_DAYS))
    )
    await db.commit()
