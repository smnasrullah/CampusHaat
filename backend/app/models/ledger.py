"""Double-entry ledger and the money records around it.

`ledger_transactions` + `ledger_entries` are APPEND-ONLY: the ORM refuses UPDATE/DELETE (below) and PostgreSQL
has a trigger that does the same (migration 0006). A correction is a new, reversing transaction.
"""
import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, Uuid, event
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, IdMixin, TimestampMixin, UTCDateTime, enum_type, utcnow
from app.models.enums import FeeBearer, LedgerAccountKind, LedgerTxnKind, OrderStatus, PaymentMethod, RefundStatus


class LedgerAccount(Base, IdMixin):
    __tablename__ = "ledger_accounts"

    code: Mapped[str] = mapped_column(String(80), unique=True)  # "platform_escrow" or "courier_payable:<user id>"
    kind: Mapped[LedgerAccountKind] = mapped_column(enum_type(LedgerAccountKind), index=True)
    owner_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class LedgerTransaction(Base, IdMixin):
    """One business event. Its entries always balance (sum of debits == sum of credits)."""

    __tablename__ = "ledger_transactions"

    kind: Mapped[LedgerTxnKind] = mapped_column(enum_type(LedgerTxnKind), index=True)
    # natural key of the event, e.g. "payment:<id>": the same event can never be posted twice, even under races
    event_key: Mapped[str] = mapped_column(String(120), unique=True)
    order_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("orders.id"), nullable=True, index=True)
    payment_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("payments.id"), nullable=True, index=True)
    payout_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("payouts.id"), nullable=True, index=True)
    refund_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("refunds.id"), nullable=True, index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    memo: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)

    entries: Mapped[list["LedgerEntry"]] = relationship(lazy="selectin", cascade="save-update")


class LedgerEntry(Base, IdMixin):
    __tablename__ = "ledger_entries"
    __table_args__ = (
        CheckConstraint("debit >= 0 AND credit >= 0", name="ck_ledger_entry_non_negative"),
        CheckConstraint("(debit = 0) <> (credit = 0)", name="ck_ledger_entry_one_side"),
    )

    transaction_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledger_transactions.id"), index=True)
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledger_accounts.id"), index=True)
    debit: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    credit: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)


@event.listens_for(LedgerTransaction, "before_update")
@event.listens_for(LedgerTransaction, "before_delete")
@event.listens_for(LedgerEntry, "before_update")
@event.listens_for(LedgerEntry, "before_delete")
def _append_only(mapper, connection, target):  # noqa: ARG001
    raise RuntimeError("ledger is append-only: post a reversing transaction instead")


class Refund(Base, IdMixin, TimestampMixin):
    """Refund of a paid order, from DISPUTED or CANCELLED-after-payment. Needs admin approval.
    Approval settles ALL money still held for the order (refund part to the buyer, the rest to courier/seller/platform)."""

    __tablename__ = "refunds"

    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id"), index=True)
    from_status: Mapped[OrderStatus] = mapped_column(enum_type(OrderStatus))
    status: Mapped[RefundStatus] = mapped_column(enum_type(RefundStatus), default=RefundStatus.PENDING_APPROVAL, index=True)
    item_refund: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)  # part of the escrowed item price
    fee_bearer: Mapped[FeeBearer] = mapped_column(enum_type(FeeBearer))
    buyer_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)  # what goes back to the buyer (computed)
    reason: Mapped[str] = mapped_column(Text)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)  # None = system (cancel after payment)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    method: Mapped[PaymentMethod | None] = mapped_column(enum_type(PaymentMethod), nullable=True)
    receiver_number_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    trx_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    paid_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class PayoutAccount(Base, TimestampMixin):
    """Where a courier/seller gets paid: one personal bKash or Nagad wallet. Number is PII -> encrypted."""

    __tablename__ = "payout_accounts"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    method: Mapped[PaymentMethod] = mapped_column(enum_type(PaymentMethod))
    number_enc: Mapped[str] = mapped_column(Text)
    confirmed_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)  # re-confirmed with TOTP on every change


class UsedTrxId(Base):
    """Every bKash/Nagad TrxID the platform has ever accepted or recorded, in or out. Primary key = can never repeat."""

    __tablename__ = "trx_ids"

    method: Mapped[PaymentMethod] = mapped_column(enum_type(PaymentMethod), primary_key=True)
    trx_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    used_for: Mapped[str] = mapped_column(String(20))  # payment | payout | refund
    ref_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class IdempotencyKey(Base, IdMixin):
    """Client-supplied Idempotency-Key for money endpoints: a retried request replays the first response."""

    __tablename__ = "idempotency_keys"
    __table_args__ = (UniqueConstraint("user_id", "scope", "key"),)

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    scope: Mapped[str] = mapped_column(String(60))
    key: Mapped[str] = mapped_column(String(100))
    request_hash: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    response_json: Mapped[dict | list | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
