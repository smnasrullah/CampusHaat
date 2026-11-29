"""Notification delivery (Phase 6): preferences, browser push subscriptions and the email / push outbox."""
import uuid
from datetime import datetime

from sqlalchemy import JSON, ForeignKey, Index, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, IdMixin, TimestampMixin, UTCDateTime, enum_type, utcnow
from app.models.enums import DeliveryChannel, DeliveryStatus, NotifyEvent


class NotificationPreference(Base, TimestampMixin):
    """One row per user, created on first change (or first message digest). A missing entry means "on"."""

    __tablename__ = "notification_preferences"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    channels: Mapped[dict] = mapped_column(JSON, default=dict)  # {"offer_new": {"email": false, "push": true}}
    # message digests: when the last one was queued, and up to which message time it covered
    email_digest_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    email_digest_until: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    push_digest_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    push_digest_until: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class PushSubscription(Base, IdMixin):
    """A browser that asked for push. Tied to the login session: a logged-out device gets nothing.
    The endpoint URL is a capability (whoever holds it can push to the device), so it is encrypted like PII."""

    __tablename__ = "push_subscriptions"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("user_sessions.id", ondelete="CASCADE"), index=True)
    endpoint_idx: Mapped[str] = mapped_column(String(64), unique=True)  # keyed hash, for upsert / delete
    endpoint_enc: Mapped[str] = mapped_column(Text)
    p256dh_enc: Mapped[str] = mapped_column(Text)
    auth_enc: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class NotificationDelivery(Base, IdMixin):
    """Outbox row: written in the same transaction as the event, sent by the worker, retried with backoff."""

    __tablename__ = "notification_deliveries"
    __table_args__ = (Index("ix_notification_deliveries_status_next_attempt_at", "status", "next_attempt_at"),)

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    notification_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("notifications.id", ondelete="CASCADE"), nullable=True, index=True)
    event: Mapped[NotifyEvent] = mapped_column(enum_type(NotifyEvent))
    kind: Mapped[str] = mapped_column(String(60))  # template name, e.g. delivery_offer, kyc_rejected, message_digest
    channel: Mapped[DeliveryChannel] = mapped_column(enum_type(DeliveryChannel))
    params: Mapped[dict] = mapped_column(JSON, default=dict)  # ids, order number, counts: never PII or message text
    status: Mapped[DeliveryStatus] = mapped_column(enum_type(DeliveryStatus), default=DeliveryStatus.PENDING)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
