"""Pure money rules: commission, settlement split and the ledger lines for every money event. No DB, no IO.

`services/ledger.py` posts exactly these lines; the property tests drive these same functions, so what is tested
is what runs. All amounts are Decimal with 2 places; nothing here ever uses float.

Accounts (see LedgerAccountKind) and the events:

    payment verified    Dr platform_escrow          Cr buyer_funds(buyer)
    release / refund    Dr buyer_funds(buyer) [+ Dr platform_expense]
                            Cr refunds(buyer)  Cr seller_payable(seller)  Cr courier_payable(courier)  Cr platform_revenue
                            (seller share below zero -> Dr seller_payable: the seller owes the platform)
    refund sent         Dr refunds(buyer)           Cr platform_escrow
    payout sent         Dr courier/seller_payable   Cr platform_escrow
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

from app.core.errors import bad_request
from app.models.enums import FeeBearer, LedgerAccountKind as K

CENT = Decimal("0.01")
ZERO = Decimal("0.00")


def q(x: Decimal | int | str) -> Decimal:
    return Decimal(x).quantize(CENT, rounding=ROUND_HALF_UP)


def commission(fee: Decimal, percent: Decimal) -> Decimal:
    """Platform cut of a delivery fee, rounded half-up to the poisha. Never more than the fee."""
    return min(q(fee), q(Decimal(fee) * Decimal(percent) / 100))


@dataclass(frozen=True)
class Line:
    kind: K
    owner_id: uuid.UUID | None
    debit: Decimal = ZERO
    credit: Decimal = ZERO


@dataclass(frozen=True)
class Settlement:
    """Where the money held for one order goes. buyer + seller + courier + revenue == held + expense."""

    buyer: Decimal  # back to the buyer (refunds account)
    seller: Decimal  # signed: negative = charged to the seller
    courier: Decimal
    revenue: Decimal
    expense: Decimal  # platform pays this from its own pocket

    @property
    def total_out(self) -> Decimal:
        return self.buyer + self.seller + self.courier + self.revenue


def settle(
    held_fee: Decimal,
    held_items: Decimal,
    commission_percent: Decimal,
    item_refund: Decimal = ZERO,
    fee_bearer: FeeBearer = FeeBearer.BUYER,
    *,
    before_pickup: bool = False,
) -> Settlement:
    """Split the held money. A normal release is `settle(fee, items, pct)` (no refund, buyer "bears" the fee = pays it).

    - before pickup the courier did no work: the fee always goes back to the buyer and the courier gets nothing;
    - otherwise the admin picks who bears the fee (decision 3, docs/09).
    """
    held_fee, held_items, item_refund = q(held_fee), q(held_items), q(item_refund)
    if held_fee < 0 or held_items < 0:
        raise bad_request("invalid_amount")
    if item_refund < 0 or item_refund > held_items:
        raise bad_request("refund_exceeds_held", "Item refund must be between 0 and the escrowed item price")
    if before_pickup and fee_bearer != FeeBearer.COURIER:
        raise bad_request("fee_bearer_before_pickup", "Before pickup the courier is not paid and the fee is refunded")
    courier_paid = fee_bearer != FeeBearer.COURIER
    cut = commission(held_fee, commission_percent) if courier_paid else ZERO
    s = Settlement(
        buyer=item_refund + (held_fee if fee_bearer != FeeBearer.BUYER else ZERO),
        seller=held_items - item_refund - (held_fee if fee_bearer == FeeBearer.SELLER else ZERO),
        courier=held_fee - cut if courier_paid else ZERO,
        revenue=cut,
        expense=held_fee if fee_bearer == FeeBearer.PLATFORM else ZERO,
    )
    assert s.total_out == held_fee + held_items + s.expense, s  # conservation: nothing created, nothing lost
    return s


# ----------------------------------------------------------------- ledger lines per event
def _clean(lines: list[Line]) -> list[Line]:
    return [ln for ln in lines if ln.debit or ln.credit]


def payment_lines(buyer_id: uuid.UUID, amount: Decimal) -> list[Line]:
    return _clean([Line(K.PLATFORM_ESCROW, None, debit=q(amount)), Line(K.BUYER_FUNDS, buyer_id, credit=q(amount))])


def settlement_lines(buyer_id: uuid.UUID, seller_id: uuid.UUID, courier_id: uuid.UUID | None, held: Decimal, s: Settlement) -> list[Line]:
    if s.courier and courier_id is None:
        raise ValueError("courier share without a courier")
    seller = Line(K.SELLER_PAYABLE, seller_id, credit=s.seller) if s.seller >= 0 else Line(K.SELLER_PAYABLE, seller_id, debit=-s.seller)
    return _clean([
        Line(K.BUYER_FUNDS, buyer_id, debit=q(held)),
        Line(K.PLATFORM_EXPENSE, None, debit=s.expense),
        Line(K.REFUNDS, buyer_id, credit=s.buyer),
        seller,
        Line(K.COURIER_PAYABLE, courier_id, credit=s.courier),
        Line(K.PLATFORM_REVENUE, None, credit=s.revenue),
    ])


def refund_paid_lines(buyer_id: uuid.UUID, amount: Decimal) -> list[Line]:
    return _clean([Line(K.REFUNDS, buyer_id, debit=q(amount)), Line(K.PLATFORM_ESCROW, None, credit=q(amount))])


def payout_lines(kind: K, payee_id: uuid.UUID, amount: Decimal) -> list[Line]:
    if kind not in (K.COURIER_PAYABLE, K.SELLER_PAYABLE):
        raise ValueError(kind)
    return _clean([Line(kind, payee_id, debit=q(amount)), Line(K.PLATFORM_ESCROW, None, credit=q(amount))])


def payout_reversal_lines(kind: K, payee_id: uuid.UUID, amount: Decimal) -> list[Line]:
    """The payout's lines mirrored: the payee is owed the amount again and it is back in escrow."""
    return [Line(ln.kind, ln.owner_id, debit=ln.credit, credit=ln.debit) for ln in payout_lines(kind, payee_id, amount)]


def is_balanced(lines: list[Line]) -> bool:
    return bool(lines) and all(
        (ln.debit >= 0 and ln.credit >= 0 and (ln.debit == 0) != (ln.credit == 0)) for ln in lines
    ) and sum((ln.debit for ln in lines), ZERO) == sum((ln.credit for ln in lines), ZERO)


# debit-normal accounts: balance = debits - credits; all others: credits - debits
DEBIT_NORMAL = {K.PLATFORM_ESCROW, K.PLATFORM_EXPENSE}


def signed_balance(kind: K, debit: Decimal, credit: Decimal) -> Decimal:
    return q(debit - credit) if kind in DEBIT_NORMAL else q(credit - debit)
