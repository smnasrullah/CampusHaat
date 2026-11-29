"""Read-only money view of one order, shaped by who is asking (the caller is already checked as a participant)."""
from __future__ import annotations

from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import LedgerEntry, LedgerTransaction, Order, Payment, Refund, User
from app.models.enums import LedgerAccountKind as K
from app.services import ledger, money_rules as mr, order_service, order_state


async def _share(db: AsyncSession, order: Order, kind: K, owner) -> Decimal:
    acc = await ledger.get_account(db, kind, owner, create=False)
    if acc is None:
        return mr.ZERO
    d, c = (
        await db.execute(
            select(func.coalesce(func.sum(LedgerEntry.debit), 0), func.coalesce(func.sum(LedgerEntry.credit), 0))
            .join(LedgerTransaction, LedgerTransaction.id == LedgerEntry.transaction_id)
            .where(LedgerEntry.account_id == acc.id, LedgerTransaction.order_id == order.id)
        )
    ).one()
    return mr.q(c - d)


async def order_money(db: AsyncSession, order: Order, actor: str, user: User) -> dict:
    fee, items = order_service.amount_parts(order)
    sees_payments = actor in (order_state.BUYER, order_state.ADMIN)
    payments = (
        (await db.execute(select(Payment).where(Payment.order_id == order.id).order_by(Payment.created_at))).scalars().all() if sees_payments else []
    )
    refunds = (await db.execute(select(Refund).where(Refund.order_id == order.id).order_by(Refund.created_at))).scalars().all()
    earning = None
    if actor == order_state.COURIER:
        earning = await _share(db, order, K.COURIER_PAYABLE, user.id)
    elif actor == order_state.SELLER:
        earning = await _share(db, order, K.SELLER_PAYABLE, user.id)
    return {
        "amount_due": fee + items,
        "fee": fee,
        "items_via_platform": items,
        "held": await ledger.held_for_order(db, order),
        "released_at": order.released_at,
        "payments": payments,
        "refunds": refunds,
        "my_earning": earning,
        "release_after_hours": get_settings().auto_complete_hours,
    }
