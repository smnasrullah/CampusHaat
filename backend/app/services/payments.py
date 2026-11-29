"""Money in, manual channel (ManualProvider): buyer submits a bKash/Nagad TrxID, an admin verifies it -> ledger +
order transition, atomically. Used for every method whose PAYMENT_MODE_<METHOD> is "manual".
The API channel is services/gateway_payments.py."""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import bad_request, forbidden, not_found
from app.core.security import encrypt_str, normalize_bd_phone
from app.models import Order, Payment, User
from app.models.base import utcnow
from app.models.enums import LedgerTxnKind, OrderStatus as S, PaymentChannel, PaymentMethod, PaymentPurpose, PaymentStatus
from app.services import ledger, money_rules as mr, order_service, order_state
from app.services.idempotency import claim_trx
from app.services.payment_providers import channel_for

WALLETS = (PaymentMethod.BKASH, PaymentMethod.NAGAD)


async def _locked_payment(db: AsyncSession, payment_id: uuid.UUID) -> Payment:
    stmt = select(Payment).where(Payment.id == payment_id)
    if ledger.is_postgres(db):
        stmt = stmt.with_for_update()
    p = (await db.execute(stmt)).scalar_one_or_none()
    if p is None:
        raise not_found("payment_not_found")
    return p


async def submit_order_payment(db: AsyncSession, order: Order, buyer: User, method: PaymentMethod, sender_number: str, trx_id: str) -> Payment:
    if order.buyer_id != buyer.id:
        raise forbidden("not_order_buyer")
    if order.status != S.AWAITING_FEE_PAYMENT:
        raise bad_request("fee_payment_not_expected")
    if method not in WALLETS:
        raise bad_request("invalid_payment_method")
    if channel_for(method) != PaymentChannel.MANUAL:
        raise bad_request("use_gateway_checkout", "This method is paid through the provider's checkout")
    sender = normalize_bd_phone(sender_number)
    if sender is None:
        raise bad_request("invalid_phone")
    fee, items = order_service.amount_parts(order)
    pay = Payment(
        id=uuid.uuid4(),
        payer_id=buyer.id,
        order_id=order.id,
        purpose=PaymentPurpose.ORDER if items else PaymentPurpose.DELIVERY_FEE,
        method=method,
        amount=fee + items,
        fee_amount=fee,
        items_amount=items,
        sender_number_enc=encrypt_str(sender),
    )
    pay.trx_id = await claim_trx(db, method, trx_id, "payment", pay.id)
    db.add(pay)
    await order_service.apply_transition(db, order, S.FEE_VERIFYING, order_state.BUYER, buyer.id)
    await db.flush()
    return pay


async def verify_payment(db: AsyncSession, payment_id: uuid.UUID, admin: User) -> Payment:
    p = await _locked_payment(db, payment_id)  # lock order: payment, then order (same everywhere -> no deadlock)
    if p.status != PaymentStatus.SUBMITTED:
        raise bad_request("payment_not_pending")
    if p.payer_id == admin.id:
        raise forbidden("cannot_verify_own_payment")
    if p.order_id is None:
        raise bad_request("payment_not_for_order")
    order = await order_service.get_order(db, p.order_id)
    if admin.id in (order.seller_id, order.courier_id):  # the payee side must not confirm the money it will receive
        raise forbidden("cannot_decide_own_order")
    fee, items = order_service.amount_parts(order)
    if mr.q(p.amount) != fee + items or mr.q(p.fee_amount) != fee or mr.q(p.items_amount) != items:
        raise bad_request("payment_amount_mismatch", "Payment does not match the amount due for this order")
    p.status, p.verified_by, p.verified_at = PaymentStatus.VERIFIED, admin.id, utcnow()
    await order_service.apply_transition(db, order, S.COURIER_ASSIGNED, order_state.ADMIN, admin.id, "payment verified")  # seller and courier read this: no TrxID
    await ledger.post(
        db, LedgerTxnKind.PAYMENT, f"payment:{p.id}", mr.payment_lines(p.payer_id, p.amount),
        order_id=order.id, payment_id=p.id, actor_id=admin.id, memo=f"{p.method.value} {p.trx_id}",
    )
    return p


async def reject_payment(db: AsyncSession, payment_id: uuid.UUID, admin: User, reason: str) -> Payment:
    p = await _locked_payment(db, payment_id)
    if p.status != PaymentStatus.SUBMITTED:
        raise bad_request("payment_not_pending")
    if p.payer_id == admin.id:
        raise forbidden("cannot_verify_own_payment")
    p.status, p.reject_reason, p.verified_by, p.verified_at = PaymentStatus.REJECTED, reason, admin.id, utcnow()
    if p.order_id:
        order = await order_service.get_order(db, p.order_id)
        if admin.id in (order.seller_id, order.courier_id):
            raise forbidden("cannot_decide_own_order")
        await order_service.apply_transition(db, order, S.AWAITING_FEE_PAYMENT, order_state.ADMIN, admin.id, f"payment rejected: {reason}")
    return p
