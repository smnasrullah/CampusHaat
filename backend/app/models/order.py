import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import UTCDateTime, Base, IdMixin, TimestampMixin, enum_type, utcnow
from app.models.enums import (
    Fulfillment,
    OfferStatus,
    OrderStatus,
    PayeeKind,
    PaymentChannel,
    PaymentMethod,
    PaymentPurpose,
    PaymentStatus,
    PayoutStatus,
)


class Order(Base, IdMixin, TimestampMixin):
    __tablename__ = "orders"

    order_no: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    buyer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    seller_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)  # shop owner or user
    shop_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("shops.id"), nullable=True)
    status: Mapped[OrderStatus] = mapped_column(enum_type(OrderStatus), default=OrderStatus.PLACED, index=True)
    fulfillment: Mapped[Fulfillment] = mapped_column(enum_type(Fulfillment))
    item_payment_method: Mapped[PaymentMethod] = mapped_column(enum_type(PaymentMethod))

    items_total: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    delivery_fee: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    # commission rate fixed when the buyer picks a courier, so a later config change never re-prices an order
    commission_percent: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=0)
    released_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)  # held money settled

    # delivery details
    pickup_area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True)
    drop_area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True, index=True)
    drop_address_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    courier_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    selected_offer_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    buyer_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    ready_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    items: Mapped[list["OrderItem"]] = relationship(lazy="selectin", cascade="all, delete-orphan")
    events: Mapped[list["OrderEvent"]] = relationship(lazy="selectin", cascade="all, delete-orphan", order_by="OrderEvent.created_at")


class OrderItem(Base, IdMixin):
    __tablename__ = "order_items"

    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("listings.id"))
    title_snapshot: Mapped[str] = mapped_column(String(200))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    quantity: Mapped[int] = mapped_column(Integer)


class OrderEvent(Base, IdMixin):
    """Append-only timeline: every status change, who did it, and why."""

    __tablename__ = "order_events"

    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    from_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    to_status: Mapped[str] = mapped_column(String(40))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class DeliveryOffer(Base, IdMixin, TimestampMixin):
    """Courier's bid for an order: own fee + own ETA. Buyer picks one."""

    __tablename__ = "delivery_offers"
    __table_args__ = (UniqueConstraint("order_id", "courier_id"),)

    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    courier_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    fee: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    eta_minutes: Mapped[int] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    status: Mapped[OfferStatus] = mapped_column(enum_type(OfferStatus), default=OfferStatus.OFFERED, index=True)


class Payment(Base, IdMixin, TimestampMixin):
    """Money the buyer/client sends in (bKash/Nagad TrxID proof). Admin verifies; verification posts to the ledger."""

    __tablename__ = "payments"
    __table_args__ = (
        UniqueConstraint("method", "trx_id"),  # same TrxID can never be reused (see also trx_ids)
        UniqueConstraint("method", "gateway_ref"),
    )

    payer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    order_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("orders.id"), nullable=True, index=True)
    milestone_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    purpose: Mapped[PaymentPurpose] = mapped_column(enum_type(PaymentPurpose))
    method: Mapped[PaymentMethod] = mapped_column(enum_type(PaymentMethod))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))  # = fee_amount + items_amount
    fee_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    items_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)  # > 0 only for escrow orders
    sender_number_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    trx_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    status: Mapped[PaymentStatus] = mapped_column(enum_type(PaymentStatus), default=PaymentStatus.SUBMITTED, index=True)
    verified_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)  # None + VERIFIED = confirmed by the provider API
    verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # --- api channel (Phase 5) ---
    channel: Mapped[PaymentChannel] = mapped_column(enum_type(PaymentChannel), default=PaymentChannel.MANUAL)
    gateway_ref: Mapped[str | None] = mapped_column(String(100), nullable=True)  # provider's payment id (bKash paymentId)
    gateway_status: Mapped[str | None] = mapped_column(String(40), nullable=True)  # last status seen at the provider
    gateway_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    gateway_checked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class WebhookEvent(Base, IdMixin):
    """Every provider notification we accepted. Unique message id = a replayed notification is never processed twice.
    Holds no payload: provider messages contain the payer's wallet number."""

    __tablename__ = "webhook_events"
    __table_args__ = (UniqueConstraint("provider", "message_id"),)

    provider: Mapped[PaymentMethod] = mapped_column(enum_type(PaymentMethod))
    message_id: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(40))
    payment_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    outcome: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Payout(Base, IdMixin, TimestampMixin):
    """Admin -> courier/seller transfer of their accumulated payable balance (weekly batch, >= payout_minimum).
    Recorded after the admin has sent the money by hand; the ledger entry is posted in the same transaction."""

    __tablename__ = "payouts"
    __table_args__ = (UniqueConstraint("method", "trx_id"),)

    payee_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    payee_kind: Mapped[PayeeKind] = mapped_column(enum_type(PayeeKind))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    status: Mapped[PayoutStatus] = mapped_column(enum_type(PayoutStatus), default=PayoutStatus.PAID, index=True)
    method: Mapped[PaymentMethod] = mapped_column(enum_type(PaymentMethod))
    receiver_number_enc: Mapped[str] = mapped_column(Text)
    trx_id: Mapped[str] = mapped_column(String(40))
    paid_by: Mapped[uuid.UUID] = mapped_column(Uuid)
    paid_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    # the money never arrived: an admin reversed the payout (FAILED), the balance is owed again
    failed_reason: Mapped[str | None] = mapped_column(Text, nullable=True)  # admin-only: may be internal
    failed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    failed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)


class OrderMeta(Base):
    """Reserved for future per-order JSON (gift wrap, coupon, etc.)."""

    __tablename__ = "order_meta"

    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), primary_key=True)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
