"""Refunds of paid orders (decision 3, docs/09).

- CANCELLED after payment (only possible before courier pickup): a refund request is opened automatically,
  full refund, the courier is not paid.
- DISPUTED (after delivery): an admin proposes item refund (full or partial) and who bears the delivery fee.
Every refund needs admin approval. Approval settles ALL money still held for the order, in the same DB transaction
as DISPUTED -> REFUNDED. Sending the refund back (TrxID) is a separate, later step.
"""
from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import bad_request, conflict, forbidden, not_found, unavailable
from app.core.security import decrypt_str
from app.models import Order, Payment, Refund, UsedTrxId, User
from app.models.base import utcnow
from app.models.enums import FeeBearer, LedgerTxnKind, OrderStatus as S, PaymentChannel, PaymentMethod, PaymentStatus, RefundStatus
from app.services import ledger, money_rules as mr, order_service, order_state
from app.services.common import notify
from app.services.idempotency import claim_trx
from app.services.payment_providers import ProviderError, provider_for

REFUNDABLE_FROM = {S.DISPUTED, S.CANCELLED}
OPEN = (RefundStatus.PENDING_APPROVAL, RefundStatus.APPROVED, RefundStatus.PAID)


def _before_pickup(order: Order) -> bool:
    # the state machine only allows CANCELLED up to COURIER_ASSIGNED, i.e. before the courier collected the item
    return order.status == S.CANCELLED


async def _open_refund(db: AsyncSession, order_id: uuid.UUID) -> Refund | None:
    return (await db.execute(select(Refund).where(Refund.order_id == order_id, Refund.status.in_(OPEN)))).scalars().first()


async def request_refund(
    db: AsyncSession, order: Order, requested_by: uuid.UUID | None, item_refund: Decimal, fee_bearer: FeeBearer, reason: str
) -> Refund:
    if order.status not in REFUNDABLE_FROM:
        raise bad_request("order_not_refundable", "Refunds are only for disputed orders or orders cancelled after payment")
    if requested_by is not None and requested_by in (order.buyer_id, order.seller_id, order.courier_id):
        raise forbidden("cannot_decide_own_order")
    if await _open_refund(db, order.id):
        raise bad_request("refund_exists")
    fee, items = await ledger.held_parts(db, order)
    if fee + items == 0:
        raise bad_request("nothing_to_refund")
    s = mr.settle(fee, items, order.commission_percent, item_refund, fee_bearer, before_pickup=_before_pickup(order))  # validates
    r = Refund(
        order_id=order.id, from_status=order.status, item_refund=mr.q(item_refund), fee_bearer=fee_bearer,
        buyer_amount=s.buyer, reason=reason, requested_by=requested_by,
    )
    db.add(r)
    await db.flush()
    return r


async def open_for_paid_cancellation(db: AsyncSession, order: Order, actor_id: uuid.UUID | None) -> Refund | None:
    """Called by apply_transition(-> CANCELLED). Money held -> full refund request, waiting for admin approval."""
    fee, items = await ledger.held_parts(db, order)
    if fee + items == 0:
        return None
    r = await request_refund(db, order, None, items, FeeBearer.COURIER, "order cancelled after payment")
    await notify(db, order.buyer_id, "refund_requested", order_id=order.id, order_no=order.order_no, amount=r.buyer_amount)
    return r


async def _load(db: AsyncSession, refund_id: uuid.UUID) -> tuple[Refund, Order]:
    r = (await db.execute(select(Refund).where(Refund.id == refund_id))).scalar_one_or_none()
    if r is None:
        raise not_found("refund_not_found")
    order = await order_service.get_order(db, r.order_id)  # row lock: order first, then the refund
    stmt = select(Refund).where(Refund.id == refund_id).execution_options(populate_existing=True)
    if ledger.is_postgres(db):
        stmt = stmt.with_for_update()
    return (await db.execute(stmt)).scalar_one(), order


async def approve(db: AsyncSession, refund_id: uuid.UUID, admin: User) -> Refund:
    r, order = await _load(db, refund_id)
    if r.status != RefundStatus.PENDING_APPROVAL:
        raise bad_request("refund_not_pending")
    if admin.id in (order.buyer_id, order.seller_id, order.courier_id):
        raise forbidden("cannot_decide_own_order")
    if order.status != r.from_status:
        raise bad_request("order_changed", f"order is now {order.status.value}")
    fee, items = await ledger.held_parts(db, order)
    s = mr.settle(fee, items, order.commission_percent, r.item_refund, r.fee_bearer, before_pickup=_before_pickup(order))
    if order.status == S.DISPUTED:
        await order_service.apply_transition(db, order, S.REFUNDED, order_state.ADMIN, admin.id, f"refund {s.buyer} approved")
    await ledger.settle_order(db, order, s, LedgerTxnKind.REFUND_APPROVED, admin.id, refund_id=r.id, memo=f"fee borne by {r.fee_bearer.value}")
    r.buyer_amount, r.approved_by, r.approved_at = s.buyer, admin.id, utcnow()
    r.status = RefundStatus.APPROVED if s.buyer > 0 else RefundStatus.PAID  # nothing to send back
    await notify(db, order.buyer_id, "refund_approved", order_id=order.id, order_no=order.order_no, amount=s.buyer)
    return r


async def reject(db: AsyncSession, refund_id: uuid.UUID, admin: User, reason: str) -> Refund:
    r, order = await _load(db, refund_id)
    if r.status != RefundStatus.PENDING_APPROVAL:
        raise bad_request("refund_not_pending")
    if admin.id in (order.buyer_id, order.seller_id, order.courier_id):
        raise forbidden("cannot_decide_own_order")
    r.status, r.reject_reason, r.approved_by, r.approved_at = RefundStatus.REJECTED, reason, admin.id, utcnow()
    return r


async def _source_payment(db: AsyncSession, order_id: uuid.UUID) -> Payment:
    src = (
        await db.execute(
            select(Payment).where(Payment.order_id == order_id, Payment.status == PaymentStatus.VERIFIED).order_by(Payment.verified_at.desc())
        )
    ).scalars().first()
    if src is None:  # pragma: no cover - an approved refund always has a verified payment behind it
        raise bad_request("nothing_to_refund")
    return src


async def receiver(db: AsyncSession, refund_id: uuid.UUID) -> tuple[PaymentMethod, str | None]:
    r = (await db.execute(select(Refund).where(Refund.id == refund_id))).scalar_one_or_none()
    if r is None:
        raise not_found("refund_not_found")
    if r.status != RefundStatus.APPROVED:
        raise bad_request("refund_not_approved")
    src = await _source_payment(db, r.order_id)
    # an API payment may not tell us the wallet number: refund it through the provider instead
    return src.method, decrypt_str(src.sender_number_enc) if src.sender_number_enc else None


async def gateway_channels(db: AsyncSession, order_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    """Orders whose verified payment came through a provider API (their refund can be sent by API)."""
    if not order_ids:
        return set()
    rows = await db.execute(select(Payment.order_id).where(
        Payment.order_id.in_(order_ids), Payment.status == PaymentStatus.VERIFIED, Payment.channel == PaymentChannel.API,
    ))
    return set(rows.scalars().all())


async def mark_paid(db: AsyncSession, refund_id: uuid.UUID, admin: User, trx_id: str) -> Refund:
    """Admin sent the refund to the wallet the buyer paid from, and records that TrxID."""
    r, order = await _load(db, refund_id)
    if r.status != RefundStatus.APPROVED:
        raise bad_request("refund_not_approved")
    src = await _source_payment(db, order.id)
    return await _record_paid(db, r, order, src, admin, trx_id)


async def pay_via_gateway(db: AsyncSession, refund_id: uuid.UUID, admin: User) -> Refund:
    """Send an approved refund back through the provider that took the payment (bKash Refund V2), then record it.
    A refund call that timed out may still have gone through, so the provider's refund list is checked first."""
    r, order = await _load(db, refund_id)
    if r.status != RefundStatus.APPROVED:
        raise bad_request("refund_not_approved")
    if admin.id in (order.buyer_id, order.seller_id, order.courier_id):
        raise forbidden("cannot_decide_own_order")
    src = await _source_payment(db, order.id)
    if src.channel != PaymentChannel.API or not src.gateway_ref or not src.trx_id:
        raise bad_request("refund_not_gateway")
    provider = provider_for(src.method, src.channel)
    amount = mr.q(r.buyer_amount)
    try:
        earlier = await provider.refund_status(gateway_ref=src.gateway_ref, trx_id=src.trx_id)
    except ProviderError as e:
        if e.transient:
            raise unavailable(e.code) from e
        earlier = []  # bKash answers with an error code when there is no refund yet
    ids = [x.refund_trx_id.upper() for x in earlier]
    used = set((await db.execute(select(UsedTrxId.trx_id).where(UsedTrxId.method == src.method, UsedTrxId.trx_id.in_(ids)))).scalars().all()) if ids else set()
    done = next((x for x in earlier if x.state == "completed" and mr.q(x.amount) == amount and x.refund_trx_id.upper() not in used), None)
    if done is None:
        try:
            done = await provider.refund(gateway_ref=src.gateway_ref, trx_id=src.trx_id, amount=amount, reason=r.reason, sku=order.order_no)
        except ProviderError as e:
            raise (unavailable(e.code) if e.transient else bad_request(e.code)) from e
        if done.state != "completed":
            raise unavailable("refund_pending", "The provider has not completed the refund yet; try again in a few minutes")
        if mr.q(done.amount) != amount:  # pragma: no cover - the provider refunds what we asked for
            raise conflict("refund_amount_mismatch")
    return await _record_paid(db, r, order, src, admin, done.refund_trx_id)


async def _record_paid(db: AsyncSession, r: Refund, order: Order, src: Payment, admin: User, trx_id: str) -> Refund:
    r.method, r.receiver_number_enc = src.method, src.sender_number_enc
    r.trx_id = await claim_trx(db, src.method, trx_id, "refund", r.id)
    r.paid_by, r.paid_at, r.status = admin.id, utcnow(), RefundStatus.PAID
    await ledger.post(
        db, LedgerTxnKind.REFUND_PAID, f"refund_paid:{r.id}", mr.refund_paid_lines(order.buyer_id, r.buyer_amount),
        order_id=order.id, refund_id=r.id, actor_id=admin.id, memo=f"{r.method.value} {r.trx_id}",
    )
    await notify(db, order.buyer_id, "refund_paid", order_id=order.id, order_no=order.order_no, amount=r.buyer_amount)
    return r
