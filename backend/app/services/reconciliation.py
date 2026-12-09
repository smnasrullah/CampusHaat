"""Reconciliation: does the ledger agree with the money records, and with itself?

Core identity:  platform_escrow balance == verified payments - paid payouts - paid refunds
Plus: every transaction balances, every money record has its ledger transaction, no payable is negative
(except seller_payable, where negative = the seller owes the platform), and no finished order still holds money.
Output contains ids and amounts only, never names, phone numbers or TrxIDs with numbers.
"""
from __future__ import annotations

import csv
import io
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import LedgerAccount, LedgerEntry, LedgerTransaction, Order, Payment, Payout, Refund
from app.models.base import utcnow
from app.models.enums import LedgerAccountKind as K, LedgerTxnKind, OrderStatus as S, PaymentStatus, PayoutStatus, RefundStatus
from app.services import ledger, money_rules as mr

_NEVER_NEGATIVE = {K.PLATFORM_ESCROW, K.BUYER_FUNDS, K.COURIER_PAYABLE, K.REFUNDS, K.PLATFORM_REVENUE, K.PLATFORM_EXPENSE}


async def _sum(db: AsyncSession, col, *where) -> Decimal:
    return mr.q((await db.execute(select(func.coalesce(func.sum(col), 0)).where(*where))).scalar_one())


async def report(db: AsyncSession) -> dict:
    issues: list[dict] = []

    def issue(code: str, ref: object = None, detail: object = None, target: tuple[str, object] | None = None) -> None:
        """target: the record the issue is about ({type, id}), for the admin screen to link to; ref/detail stay as text."""
        issues.append({
            "code": code, "ref": str(ref) if ref is not None else None, "detail": str(detail) if detail is not None else None,
            "target": {"type": target[0], "id": str(target[1])} if target else None,
        })

    # 1. every transaction balances; the whole ledger balances
    for txn_id, d, c in (
        await db.execute(
            select(LedgerEntry.transaction_id, func.sum(LedgerEntry.debit), func.sum(LedgerEntry.credit)).group_by(LedgerEntry.transaction_id)
        )
    ).all():
        if mr.q(d) != mr.q(c):
            issue("unbalanced_transaction", txn_id, f"debit {mr.q(d)} credit {mr.q(c)}", ("ledger_txn", txn_id))
    total_debit, total_credit = await _sum(db, LedgerEntry.debit), await _sum(db, LedgerEntry.credit)
    if total_debit != total_credit:
        issue("ledger_unbalanced", None, f"debit {total_debit} credit {total_credit}")

    # 2. balances per account kind
    by_kind: dict[str, Decimal] = {k.value: mr.ZERO for k in K}
    rows = (
        await db.execute(
            select(LedgerAccount, func.coalesce(func.sum(LedgerEntry.debit), 0), func.coalesce(func.sum(LedgerEntry.credit), 0))
            .outerjoin(LedgerEntry, LedgerEntry.account_id == LedgerAccount.id)
            .group_by(LedgerAccount.id)
        )
    ).all()
    accounts = []
    for acc, d, c in rows:
        bal = mr.signed_balance(acc.kind, Decimal(d), Decimal(c))
        by_kind[acc.kind.value] += bal
        accounts.append({"account": acc.code, "kind": acc.kind.value, "owner_id": acc.owner_id, "balance": bal})
        if bal < 0 and acc.kind in _NEVER_NEGATIVE:
            issue("negative_balance", acc.code, bal, ("ledger_account", acc.id))

    # 3. the core identity against the money records
    verified = await _sum(db, Payment.amount, Payment.status == PaymentStatus.VERIFIED)
    paid_out = await _sum(db, Payout.amount, Payout.status == PayoutStatus.PAID)
    refunded = await _sum(db, Refund.buyer_amount, Refund.status == RefundStatus.PAID, Refund.trx_id.is_not(None))
    expected = verified - paid_out - refunded
    escrow = by_kind[K.PLATFORM_ESCROW.value]
    if escrow != expected:
        issue("escrow_mismatch", None, f"ledger {escrow} expected {expected}")

    # 4. every money record has exactly its ledger transaction
    async def missing(model, status_col, status, fk):
        posted = select(fk).where(fk.is_not(None))
        return (await db.execute(select(model.id).where(status_col == status, model.id.not_in(posted)))).scalars().all()

    unposted = select(LedgerTransaction.payment_id).where(LedgerTransaction.payment_id.is_not(None))
    for pid, order_id in (
        await db.execute(select(Payment.id, Payment.order_id).where(Payment.status == PaymentStatus.VERIFIED, Payment.id.not_in(unposted)))
    ).all():
        # the order's page lists every payment (the payments page only those waiting for review)
        issue("payment_not_posted", pid, target=("order", order_id) if order_id else ("payment", pid))
    for pid in await missing(Payout, Payout.status, PayoutStatus.PAID, LedgerTransaction.payout_id):
        issue("payout_not_posted", pid, target=("payout", pid))
    reversed_ = select(LedgerTransaction.payout_id).where(LedgerTransaction.kind == LedgerTxnKind.PAYOUT_REVERSED)
    for pid in (await db.execute(select(Payout.id).where(Payout.status == PayoutStatus.FAILED, Payout.id.not_in(reversed_)))).scalars().all():
        issue("payout_reversal_not_posted", pid, target=("payout", pid))
    approved_or_paid = select(LedgerTransaction.refund_id).where(LedgerTransaction.refund_id.is_not(None))
    for rid in (
        await db.execute(select(Refund.id).where(Refund.status.in_([RefundStatus.APPROVED, RefundStatus.PAID]), Refund.id.not_in(approved_or_paid)))
    ).scalars().all():
        issue("refund_not_posted", rid, target=("refund", rid))

    # 5. finished orders must not still hold money; cancelled-with-money needs an open refund
    held_orders = (
        await db.execute(
            select(Order).where(Order.released_at.is_(None), Order.id.in_(select(Payment.order_id).where(Payment.status == PaymentStatus.VERIFIED)))
        )
    ).scalars().all()
    for o in held_orders:
        held = await ledger.held_for_order(db, o)
        if held == 0:
            continue
        if o.status in (S.COMPLETED, S.REFUNDED):
            issue("finished_order_holds_money", o.order_no, held, ("order", o.id))
        elif o.status == S.CANCELLED:
            pending = (await db.execute(select(Refund.id).where(Refund.order_id == o.id, Refund.status == RefundStatus.PENDING_APPROVAL))).first()
            if not pending:
                issue("cancelled_order_without_refund", o.order_no, held, ("order", o.id))

    return {
        "generated_at": utcnow(),
        "ok": not issues,
        "verified_payments": verified,
        "payouts_paid": paid_out,
        "refunds_paid": refunded,
        "expected_escrow": expected,
        "escrow_balance": escrow,
        "total_debit": total_debit,
        "total_credit": total_credit,
        "balances_by_kind": by_kind,
        "accounts": sorted(accounts, key=lambda a: (a["kind"], a["account"])),
        "issues": issues,
    }


def to_csv(rep: dict) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["section", "key", "value", "detail"])
    for k in ("generated_at", "ok", "verified_payments", "payouts_paid", "refunds_paid", "expected_escrow", "escrow_balance", "total_debit", "total_credit"):
        w.writerow(["summary", k, rep[k], ""])
    for k, v in rep["balances_by_kind"].items():
        w.writerow(["balance_by_kind", k, v, ""])
    for a in rep["accounts"]:
        w.writerow(["account", a["account"], a["balance"], a["kind"]])
    for i in rep["issues"]:
        w.writerow(["issue", i["code"], i["ref"] or "", i["detail"] or ""])
    return buf.getvalue()
