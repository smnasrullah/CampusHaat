"""Money out to couriers and sellers (decisions 4 and 5b, docs/09).

Released earnings build up in courier_payable / seller_payable. Once a week the admin pays every payee whose
balance is >= payout_minimum to the payee's saved bKash/Nagad wallet, then records the TrxID here.
"""
from __future__ import annotations

import uuid
from datetime import timedelta
from decimal import Decimal

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.csvsafe import guard as _cell
from app.core.errors import bad_request, forbidden, not_found
from app.core.security import decrypt_str, encrypt_str, normalize_bd_phone
from app.models import LedgerAccount, LedgerEntry, Payout, PayoutAccount, User
from app.models.base import utcnow
from app.models.enums import LedgerAccountKind as K, LedgerTxnKind, PayeeKind, PaymentMethod, PayoutStatus
from app.services import ledger, money_rules as mr
from app.services.accounts import notify_admins, require_step_up
from app.services.common import notify
from app.services.idempotency import claim_trx

PAYABLE = {PayeeKind.COURIER: K.COURIER_PAYABLE, PayeeKind.SELLER: K.SELLER_PAYABLE}


def mask(number: str) -> str:
    return number[:-8] + "*****" + number[-3:] if len(number) > 8 else "***"


async def set_payout_account(
    db: AsyncSession, user: User, method: PaymentMethod, number: str, code: str, request: Request, verify_method: str = "totp"
) -> PayoutAccount:
    """Save or change the payout wallet. Re-confirmed every time with a fresh code of an enrolled method (authenticator
    or Gmail OTP; a stolen session alone must not be able to redirect someone's earnings)."""
    if method not in (PaymentMethod.BKASH, PaymentMethod.NAGAD):
        raise bad_request("invalid_payment_method")
    phone = normalize_bd_phone(number)
    if phone is None:
        raise bad_request("invalid_phone")
    user = await require_step_up(db, user, verify_method, code, request, "wallet.step_up_failed")
    acc = (await db.execute(select(PayoutAccount).where(PayoutAccount.user_id == user.id))).scalar_one_or_none()
    if acc is None:
        acc = PayoutAccount(user_id=user.id, method=method, number_enc=encrypt_str(phone), confirmed_at=utcnow())
        db.add(acc)
    else:
        acc.method, acc.number_enc, acc.confirmed_at = method, encrypt_str(phone), utcnow()
    await notify(db, user.id, "payout_account_changed", method=method.value)  # tells the owner if it wasn't them
    return acc


async def payout_account(db: AsyncSession, user_id: uuid.UUID) -> PayoutAccount | None:
    return (await db.execute(select(PayoutAccount).where(PayoutAccount.user_id == user_id))).scalar_one_or_none()


async def payable_balances(db: AsyncSession) -> list[tuple[LedgerAccount, Decimal]]:
    rows = (
        await db.execute(
            select(LedgerAccount, func.coalesce(func.sum(LedgerEntry.credit), 0) - func.coalesce(func.sum(LedgerEntry.debit), 0))
            .join(LedgerEntry, LedgerEntry.account_id == LedgerAccount.id)
            .where(LedgerAccount.kind.in_([K.COURIER_PAYABLE, K.SELLER_PAYABLE]))
            .group_by(LedgerAccount.id)
        )
    ).all()
    return [(acc, mr.q(bal)) for acc, bal in rows]


async def due(db: AsyncSession) -> list[dict]:
    """This week's batch: every payee at or above the minimum. Includes the wallet to send to (admin only)."""
    minimum = mr.q(get_settings().payout_minimum)
    out = []
    for acc, bal in await payable_balances(db):
        if bal < minimum or bal <= 0:
            continue
        user = (await db.execute(select(User).where(User.id == acc.owner_id))).scalar_one()
        pa = await payout_account(db, acc.owner_id)
        out.append({
            "payee_id": acc.owner_id,
            "payee_kind": PayeeKind.COURIER if acc.kind == K.COURIER_PAYABLE else PayeeKind.SELLER,
            "payee_name": user.full_name,
            "balance": bal,
            "method": pa.method if pa else None,
            "receiver_number": decrypt_str(pa.number_enc) if pa else None,
        })
    return sorted(out, key=lambda r: -r["balance"])


CSV_COLUMNS = ("payee_kind", "payee_id", "payee_name", "method", "receiver_number", "amount")


def local_number(e164: str) -> str:
    """+8801XXXXXXXXX -> 01XXXXXXXXX (the 11-digit form wallet apps and bulk-send sheets use)."""
    return "0" + e164[4:] if e164.startswith("+880") else e164


def due_csv(rows: list[dict]) -> str:
    """This week's batch as CSV, for sending in bulk from the bKash/Nagad merchant portal or app. Neither provider
    gives us a payout-to-personal-wallet API (docs/09), so the admin still sends and then records each TrxID.
    Payees without a saved wallet are left out: there is nowhere to send their money yet."""
    import csv
    import io

    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\r\n")
    w.writerow(CSV_COLUMNS)
    for r in rows:
        if not r["receiver_number"]:
            continue
        w.writerow([_cell(r["payee_kind"].value), _cell(r["payee_id"]), _cell(r["payee_name"]), _cell(r["method"].value),
                    _cell(local_number(r["receiver_number"])), _cell(f"{mr.q(r['balance'])}")])
    return buf.getvalue()


async def needs_step_up(db: AsyncSession, payee_id: uuid.UUID, amount: Decimal) -> bool:
    """Payouts to this payee in the last 24 h plus `amount` reach ADMIN_PAYOUT_STEPUP_AMOUNT."""
    recent = (
        await db.execute(
            select(func.coalesce(func.sum(Payout.amount), 0)).where(
                Payout.payee_id == payee_id, Payout.status == PayoutStatus.PAID, Payout.paid_at >= utcnow() - timedelta(hours=24)
            )
        )
    ).scalar_one()
    return mr.q(Decimal(recent)) + mr.q(amount) >= mr.q(get_settings().admin_payout_stepup_amount)


async def record_payout(
    db: AsyncSession, admin: User, payee_id: uuid.UUID, kind: PayeeKind, amount: Decimal, trx_id: str, *, stepped_up: bool = False
) -> Payout:
    """stepped_up: the admin's authenticator code was checked for this request. Without it, payouts to this payee in
    the last 24 h plus this one must stay under ADMIN_PAYOUT_STEPUP_AMOUNT (checked under the payee's ledger lock, so two
    payouts racing cannot both slip under it)."""
    if payee_id == admin.id:
        raise forbidden("cannot_pay_self")
    amount = mr.q(amount)
    acc = await ledger.get_account(db, PAYABLE[kind], payee_id, create=False, lock=True)  # serialises payouts per payee
    if acc is None:
        raise not_found("nothing_payable")
    bal = await ledger.account_balance(db, acc)
    if amount <= 0 or amount > bal:
        raise bad_request("payout_exceeds_balance", f"balance is {bal}")
    if amount < mr.q(get_settings().payout_minimum):
        raise bad_request("payout_below_minimum")
    if not stepped_up and await needs_step_up(db, payee_id, amount):
        raise forbidden("step_up_required")
    pa = await payout_account(db, payee_id)
    if pa is None:
        raise bad_request("no_payout_account", "The payee has not saved a bKash/Nagad number yet")
    p = Payout(id=uuid.uuid4(), payee_id=payee_id, payee_kind=kind, amount=amount, method=pa.method,
               receiver_number_enc=pa.number_enc, paid_by=admin.id, paid_at=utcnow())
    p.trx_id = await claim_trx(db, pa.method, trx_id, "payout", p.id)
    db.add(p)
    await db.flush()
    await ledger.post(db, LedgerTxnKind.PAYOUT, f"payout:{p.id}", mr.payout_lines(acc.kind, payee_id, amount),
                      payout_id=p.id, actor_id=admin.id, memo=f"{pa.method.value} {p.trx_id}")
    await notify(db, payee_id, "payout_paid", amount=amount, method=pa.method.value)
    return p


async def reverse_payout(db: AsyncSession, admin: User, payout_id: uuid.UUID, reason: str) -> Payout:
    """The money never arrived (wrong number, provider refused it): the payout becomes FAILED and the payee is owed the
    amount again. Its TrxID stays used. Serialised with other payouts to the same payee by their ledger lock."""
    p = (await db.execute(select(Payout).where(Payout.id == payout_id))).scalar_one_or_none()
    if p is None:
        raise not_found("payout_not_found")
    await ledger.get_account(db, PAYABLE[p.payee_kind], p.payee_id, create=False, lock=True)
    p = (await db.execute(select(Payout).where(Payout.id == payout_id).execution_options(populate_existing=True))).scalar_one()
    if p.status != PayoutStatus.PAID:
        raise bad_request("payout_not_paid", "Only a paid payout can be reversed")
    p.status, p.failed_reason, p.failed_at, p.failed_by = PayoutStatus.FAILED, reason, utcnow(), admin.id
    await ledger.post(db, LedgerTxnKind.PAYOUT_REVERSED, f"payout-reversed:{p.id}", mr.payout_reversal_lines(PAYABLE[p.payee_kind], p.payee_id, p.amount),
                      payout_id=p.id, actor_id=admin.id, memo=f"{p.method.value} {p.trx_id} reversed")
    await notify(db, p.payee_id, "payout_failed", amount=p.amount)  # never the reason: it may be internal
    await notify_admins(db, "payout_reversed", amount=p.amount, payout_id=p.id)
    return p


async def earnings(db: AsyncSession, user: User) -> dict:
    pa = await payout_account(db, user.id)
    payouts = (await db.execute(select(Payout).where(Payout.payee_id == user.id).order_by(Payout.paid_at.desc()).limit(100))).scalars().all()
    return {
        "courier_balance": await ledger.balance(db, K.COURIER_PAYABLE, user.id),
        "seller_balance": await ledger.balance(db, K.SELLER_PAYABLE, user.id),
        "payout_minimum": mr.q(get_settings().payout_minimum),
        "payout_account": {"method": pa.method, "number": mask(decrypt_str(pa.number_enc)), "confirmed_at": pa.confirmed_at} if pa else None,
        "payouts": payouts,
    }
