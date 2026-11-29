"""Ledger posting and balances. The ONLY code that writes ledger rows.

Every post happens in the caller's DB transaction (the same one as the order transition / payment / payout row),
so either all of it commits or none of it does. `event_key` is unique: the same business event can never be
posted twice, whatever the race.
"""
from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, conflict
from app.models import LedgerAccount, LedgerEntry, LedgerTransaction, Order, Payment
from app.models.base import utcnow
from app.models.enums import LedgerAccountKind as K, LedgerTxnKind, PaymentStatus
from app.services import money_rules as mr


def is_postgres(db: AsyncSession) -> bool:
    return db.bind is not None and db.bind.dialect.name == "postgresql"


def account_code(kind: K, owner_id: uuid.UUID | None) -> str:
    return kind.value if owner_id is None else f"{kind.value}:{owner_id}"


async def get_account(db: AsyncSession, kind: K, owner_id: uuid.UUID | None, *, create: bool = True, lock: bool = False) -> LedgerAccount | None:
    """Fetch (or create) an account. lock=True takes a row lock on PostgreSQL to serialise balance checks."""
    code = account_code(kind, owner_id)
    stmt = select(LedgerAccount).where(LedgerAccount.code == code)
    if lock and is_postgres(db):
        stmt = stmt.with_for_update()
    acc = (await db.execute(stmt)).scalar_one_or_none()
    if acc is not None or not create:
        return acc
    try:
        async with db.begin_nested():  # concurrent first use of the same account: one insert wins
            acc = LedgerAccount(code=code, kind=kind, owner_id=owner_id)
            db.add(acc)
    except IntegrityError:
        acc = (await db.execute(stmt)).scalar_one()
    return acc


async def post(
    db: AsyncSession,
    kind: LedgerTxnKind,
    event_key: str,
    lines: list[mr.Line],
    *,
    order_id: uuid.UUID | None = None,
    payment_id: uuid.UUID | None = None,
    payout_id: uuid.UUID | None = None,
    refund_id: uuid.UUID | None = None,
    actor_id: uuid.UUID | None = None,
    memo: str | None = None,
) -> LedgerTransaction:
    if not mr.is_balanced(lines):
        raise AppError("ledger_unbalanced", "internal accounting error", 500)
    if (await db.execute(select(LedgerTransaction.id).where(LedgerTransaction.event_key == event_key))).first():
        raise conflict("already_posted", "This money event was already recorded")
    txn = LedgerTransaction(
        kind=kind, event_key=event_key, order_id=order_id, payment_id=payment_id, payout_id=payout_id,
        refund_id=refund_id, actor_id=actor_id, memo=memo, entries=[],
    )
    for ln in lines:
        acc = await get_account(db, ln.kind, ln.owner_id)
        txn.entries.append(LedgerEntry(account_id=acc.id, debit=ln.debit, credit=ln.credit))
    db.add(txn)
    try:
        await db.flush()  # surface the unique event_key race here, inside the request, not at commit
    except IntegrityError as e:
        raise conflict("already_posted", "This money event was already recorded") from e
    return txn


# ------------------------------------------------------------------------ balances
async def balance(db: AsyncSession, kind: K, owner_id: uuid.UUID | None) -> Decimal:
    acc = await get_account(db, kind, owner_id, create=False)
    if acc is None:
        return mr.ZERO
    return await account_balance(db, acc)


async def account_balance(db: AsyncSession, acc: LedgerAccount) -> Decimal:
    d, c = (
        await db.execute(
            select(func.coalesce(func.sum(LedgerEntry.debit), 0), func.coalesce(func.sum(LedgerEntry.credit), 0)).where(LedgerEntry.account_id == acc.id)
        )
    ).one()
    return mr.signed_balance(acc.kind, Decimal(d), Decimal(c))


async def held_for_order(db: AsyncSession, order: Order) -> Decimal:
    """Money in buyer_funds for this order: paid in, not yet released or refunded."""
    acc = await get_account(db, K.BUYER_FUNDS, order.buyer_id, create=False)
    if acc is None:
        return mr.ZERO
    d, c = (
        await db.execute(
            select(func.coalesce(func.sum(LedgerEntry.debit), 0), func.coalesce(func.sum(LedgerEntry.credit), 0))
            .join(LedgerTransaction, LedgerTransaction.id == LedgerEntry.transaction_id)
            .where(LedgerEntry.account_id == acc.id, LedgerTransaction.order_id == order.id)
        )
    ).one()
    return mr.q(Decimal(c) - Decimal(d))


async def held_parts(db: AsyncSession, order: Order) -> tuple[Decimal, Decimal]:
    """(fee, items) still held for the order. Cross-checked against the ledger: a mismatch stops the money flow."""
    if order.released_at is not None:
        return mr.ZERO, mr.ZERO
    fee, items = (
        await db.execute(
            select(func.coalesce(func.sum(Payment.fee_amount), 0), func.coalesce(func.sum(Payment.items_amount), 0)).where(
                Payment.order_id == order.id, Payment.status == PaymentStatus.VERIFIED
            )
        )
    ).one()
    fee, items = mr.q(fee), mr.q(items)
    if await held_for_order(db, order) != fee + items:
        raise AppError("ledger_mismatch", "Held money does not match verified payments; ask an admin to reconcile", 409)
    return fee, items


async def settle_order(db: AsyncSession, order: Order, s: mr.Settlement, kind: LedgerTxnKind, actor_id: uuid.UUID | None, **ref) -> LedgerTransaction:
    """Post the one-and-only settlement of an order's held money (release OR refund: same event key)."""
    fee, items = await held_parts(db, order)
    held = fee + items
    if s.total_out - s.expense != held:
        raise AppError("ledger_unbalanced", "settlement does not match held money", 500)
    txn = await post(
        db, kind, f"settle:{order.id}", mr.settlement_lines(order.buyer_id, order.seller_id, order.courier_id, held, s),
        order_id=order.id, actor_id=actor_id, **ref,
    )
    order.released_at = utcnow()
    return txn
