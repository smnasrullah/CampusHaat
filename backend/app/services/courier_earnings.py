"""What a courier earned, read from the ledger (never recomputed from fees): net of the platform's share and of anything
taken back by a refund. Payouts are batches of the whole payable balance, so they are listed apart from deliveries."""
from __future__ import annotations

import csv
import io
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import LedgerAccount, LedgerEntry, LedgerTransaction, Order, Payout, User
from app.models.enums import LedgerAccountKind as K, OrderStatus as S, PayeeKind, PayoutStatus
from app.schemas.api import CourierEarningsOut, EarningJobOut, PayoutOut
from app.services import courier, ledger, money_rules as mr

HELD = (S.DELIVERED, S.DISPUTED)  # delivered, the money not yet released


async def per_order(db: AsyncSession, courier_id) -> list[tuple[Order, Decimal]]:
    """(order, what it put on the courier's payable account), newest release first. Payout entries carry no order."""
    stmt = (
        select(LedgerTransaction.order_id, func.sum(LedgerEntry.credit), func.sum(LedgerEntry.debit))
        .join(LedgerEntry, LedgerEntry.transaction_id == LedgerTransaction.id)
        .join(LedgerAccount, LedgerAccount.id == LedgerEntry.account_id)
        .where(LedgerAccount.kind == K.COURIER_PAYABLE, LedgerAccount.owner_id == courier_id, LedgerTransaction.order_id.is_not(None))
        .group_by(LedgerTransaction.order_id)
    )
    shares = {oid: mr.q(Decimal(credit) - Decimal(debit)) for oid, credit, debit in (await db.execute(stmt)).all()}
    if not shares:
        return []
    orders = (await db.execute(select(Order).where(Order.id.in_(shares)).order_by(Order.completed_at.desc(), Order.created_at.desc()))).scalars()
    return [(o, shares[o.id]) for o in orders]


def _job(order: Order, net: Decimal) -> EarningJobOut:
    cut = mr.q(order.delivery_fee) - mr.settle(order.delivery_fee, mr.ZERO, order.commission_percent).courier
    return EarningJobOut(order_id=order.id, order_no=order.order_no, completed_at=order.completed_at, fee=mr.q(order.delivery_fee), platform_cut=cut, net=net)


async def summary(db: AsyncSession, user: User) -> CourierEarningsOut:
    dp = await courier.profile(db, user)
    rows = await per_order(db, user.id)
    waiting = (await db.execute(select(Order).where(Order.courier_id == user.id, Order.status.in_(HELD)))).scalars()
    held = sum((mr.settle(o.delivery_fee, mr.ZERO, o.commission_percent).courier for o in waiting), mr.ZERO)
    # every payout, a failed one too (its notice leads here); only paid ones count as paid
    payouts = (
        await db.execute(
            select(Payout).where(Payout.payee_id == user.id, Payout.payee_kind == PayeeKind.COURIER).order_by(Payout.paid_at.desc())
        )
    ).scalars().all()
    return CourierEarningsOut(
        earned=mr.q(sum((net for _, net in rows), mr.ZERO)),
        pending=mr.q(await ledger.balance(db, K.COURIER_PAYABLE, user.id)),
        held=mr.q(held),
        paid=mr.q(sum((p.amount for p in payouts if p.status == PayoutStatus.PAID), mr.ZERO)),  # a failed payout never arrived
        rating=dp.rating,
        completed_count=dp.completed_count,
        jobs=[_job(o, net) for o, net in rows[:500]],
        payouts=[PayoutOut.model_validate(p) for p in payouts],
    )


def to_csv(e: CourierEarningsOut) -> str:
    """Our own values only (order numbers, provider transaction ids, amounts); no names, numbers or addresses."""
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\r\n")
    w.writerow(("type", "date", "reference", "fee", "platform_share", "amount"))
    for j in e.jobs:
        w.writerow(("delivery", j.completed_at.date().isoformat() if j.completed_at else "", j.order_no, j.fee, j.platform_cut, j.net))
    names = {"bkash": "bKash", "nagad": "Nagad"}
    for p in e.payouts:
        w.writerow(("payout", p.paid_at.date().isoformat(), f"{names.get(p.method.value, p.method.value)} {p.trx_id}", "", "", p.amount))
    return buf.getvalue()
