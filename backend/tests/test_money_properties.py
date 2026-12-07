"""Property tests (hypothesis) for the money rules.

They drive the REAL state machine (order_state.check_transition) and the REAL settlement/ledger-line functions
(money_rules, which services/ledger.py posts verbatim) through random sequences, and check after every step:
the ledger balances, nothing creates or loses money, no account that must not go negative does, and a finished
order holds nothing. The DB layer on top of these functions is covered by test_money.py / test_money_concurrency.py.
"""
from collections import defaultdict
from decimal import Decimal

from hypothesis import HealthCheck, assume, given, settings, strategies as st
from hypothesis.stateful import RuleBasedStateMachine, initialize, invariant, precondition, rule

from app.core.errors import AppError
from app.models.enums import FeeBearer, Fulfillment, LedgerAccountKind as K, OrderStatus as S
from app.services import money_rules as mr, order_state

money = st.decimals(min_value=Decimal("0"), max_value=Decimal("50000"), places=2, allow_nan=False, allow_infinity=False)
pos_money = st.decimals(min_value=Decimal("0.01"), max_value=Decimal("5000"), places=2, allow_nan=False, allow_infinity=False)
percent = st.decimals(min_value=Decimal("0"), max_value=Decimal("100"), places=2, allow_nan=False, allow_infinity=False)
bearers = st.sampled_from(list(FeeBearer))
BUYER, SELLER, COURIER = "buyer-1", "seller-1", "courier-1"  # account owners (opaque ids)


@given(fee=money, pct=percent)
def test_commission_is_between_zero_and_fee(fee, pct):
    c = mr.commission(fee, pct)
    assert mr.ZERO <= c <= fee and c == c.quantize(mr.CENT)


@given(fee=money, items=money, pct=percent, frac=st.fractions(0, 1), bearer=bearers, before_pickup=st.booleans())
def test_settlement_conserves_money_and_balances(fee, items, pct, frac, bearer, before_pickup):
    item_refund = mr.q(items * Decimal(frac.numerator) / Decimal(frac.denominator))
    try:
        s = mr.settle(fee, items, pct, item_refund, bearer, before_pickup=before_pickup)
    except AppError as e:
        assert e.detail["code"] == "fee_bearer_before_pickup" and before_pickup and bearer != FeeBearer.COURIER
        return
    assert s.total_out == fee + items + s.expense  # nothing created, nothing lost
    assert min(s.buyer, s.courier, s.revenue, s.expense) >= 0
    assert s.buyer <= fee + items  # the buyer never gets back more than they paid
    if bearer == FeeBearer.COURIER:
        assert s.courier == s.revenue == 0
    if before_pickup:
        assert s.buyer == fee + item_refund
    lines = mr.settlement_lines(BUYER, SELLER, COURIER, fee + items, s)
    assert (fee + items + s.expense == 0 and lines == []) or mr.is_balanced(lines)


@given(items=money, refund=pos_money)
def test_refund_above_held_is_refused(items, refund):
    assume(refund > items)
    try:
        mr.settle(Decimal("10"), items, Decimal("0"), refund, FeeBearer.BUYER)
    except AppError as e:
        assert e.detail["code"] == "refund_exceeds_held"
    else:
        raise AssertionError("refund above held money was accepted")


# ------------------------------------------------------------------ random order lifecycles
MONEY_TRANSITIONS = [(a, b, actors) for (a, b), actors in order_state.TRANSITIONS.items() if (a, b) != (S.DISPUTED, S.REFUNDED)]
A, B, C, SE = order_state.ADMIN, order_state.BUYER, order_state.COURIER, order_state.SELLER
# forward moves along the paid delivery path, including the money branches (cancel after payment, dispute)
HAPPY = {
    S.PLACED: [(S.AWAITING_COURIER_SELECTION, SE)],
    S.AWAITING_COURIER_SELECTION: [(S.AWAITING_FEE_PAYMENT, B)],
    S.AWAITING_FEE_PAYMENT: [(S.FEE_VERIFYING, B)],
    S.FEE_VERIFYING: [(S.COURIER_ASSIGNED, A)],
    S.COURIER_ASSIGNED: [(S.PICKED_UP_BY_COURIER, C), (S.CANCELLED, A)],
    S.PICKED_UP_BY_COURIER: [(S.OUT_FOR_DELIVERY, C)],
    S.OUT_FOR_DELIVERY: [(S.DELIVERED, C)],
    S.DELIVERED: [(S.COMPLETED, B), (S.DISPUTED, B)],
    S.DISPUTED: [(S.COMPLETED, A)],
}


class LedgerMachine(RuleBasedStateMachine):
    """Many delivery orders moving through the real state machine; money effects as apply_transition does them."""

    @initialize()
    def setup(self):
        self.bal: dict[tuple, list[Decimal]] = defaultdict(lambda: [mr.ZERO, mr.ZERO])  # (kind, owner) -> [debit, credit]
        self.orders: list[dict] = []
        self.cash_in = self.payouts = self.refunds_paid = mr.ZERO

    def post(self, lines):
        assert mr.is_balanced(lines), lines
        for ln in lines:
            self.bal[(ln.kind, ln.owner_id)][0] += ln.debit
            self.bal[(ln.kind, ln.owner_id)][1] += ln.credit

    def balance(self, kind, owner=None) -> Decimal:
        d, c = self.bal[(kind, owner)]
        return mr.signed_balance(kind, d, c)

    @rule(escrow=st.booleans(), fee=pos_money, items=pos_money, pct=percent)
    def new_order(self, escrow, fee, items, pct):
        n = len(self.orders)
        self.orders.append({"status": S.PLACED, "fee": fee, "items": items if escrow else mr.ZERO, "pct": pct, "paid": False,
                            "settled": False, "owed": mr.ZERO, "buyer": f"b{n % 3}", "seller": f"s{n % 2}", "courier": f"c{n % 2}"})

    def held(self, o) -> Decimal:
        return o["fee"] + o["items"] if o["paid"] and not o["settled"] else mr.ZERO

    @precondition(lambda self: self.orders)
    @rule(data=st.data())
    def transition(self, data):
        o = data.draw(st.sampled_from(self.orders))
        options = [(b, actor) for a, b, actors in MONEY_TRANSITIONS if a == o["status"] for actor in sorted(actors)]
        if not options:  # terminal
            return
        to, actor = data.draw(st.sampled_from(options))
        try:
            self.apply(o, to, actor)
        except AppError:  # e.g. a pickup-only transition on a delivery order: refused, nothing changes
            return

    @precondition(lambda self: any(o["status"] in HAPPY for o in self.orders))
    @rule(data=st.data())
    def advance(self, data):
        """One step along the paid delivery path (a pure random walk rarely gets an order as far as payment)."""
        o = data.draw(st.sampled_from([o for o in self.orders if o["status"] in HAPPY]))
        to, actor = data.draw(st.sampled_from(HAPPY[o["status"]]))
        self.apply(o, to, actor)

    def apply(self, o, to, actor):
        order_state.check_transition(o["status"], to, actor, Fulfillment.DELIVERY)
        o["status"] = to
        if to == S.COURIER_ASSIGNED:  # payment verified
            amount = o["fee"] + o["items"]
            self.post(mr.payment_lines(o["buyer"], amount))
            self.cash_in += amount
            o["paid"] = True
        if to == S.COMPLETED and self.held(o):
            self.settle(o, mr.settle(o["fee"], o["items"], o["pct"]))

    def settle(self, o, s):
        assert not o["settled"], "an order is settled once"
        self.post(mr.settlement_lines(o["buyer"], o["seller"], o["courier"], self.held(o), s))
        o["settled"], o["owed"] = True, s.buyer

    def refundable(self):
        return [o for o in self.orders if o["status"] in (S.DISPUTED, S.CANCELLED) and self.held(o) > 0]

    @precondition(lambda self: self.refundable())
    @rule(data=st.data(), frac=st.fractions(0, 1), bearer=bearers)
    def approve_refund(self, data, frac, bearer):
        o = data.draw(st.sampled_from(self.refundable()))
        item_refund = mr.q(o["items"] * Decimal(frac.numerator) / Decimal(frac.denominator))
        try:
            s = mr.settle(o["fee"], o["items"], o["pct"], item_refund, bearer, before_pickup=o["status"] == S.CANCELLED)
        except AppError:
            return
        if o["status"] == S.DISPUTED:
            order_state.check_transition(S.DISPUTED, S.REFUNDED, order_state.ADMIN, Fulfillment.DELIVERY)
            o["status"] = S.REFUNDED
        self.settle(o, s)

    @precondition(lambda self: any(o["owed"] > 0 for o in self.orders))
    @rule(data=st.data())
    def pay_refund(self, data):
        o = data.draw(st.sampled_from([o for o in self.orders if o["owed"] > 0]))
        self.post(mr.refund_paid_lines(o["buyer"], o["owed"]))
        self.refunds_paid += o["owed"]
        o["owed"] = mr.ZERO

    def payable(self):
        return [(k, w) for k, w in ((K.COURIER_PAYABLE, "c0"), (K.COURIER_PAYABLE, "c1"), (K.SELLER_PAYABLE, "s0"), (K.SELLER_PAYABLE, "s1")) if self.balance(k, w) > 0]

    @precondition(lambda self: self.payable())
    @rule(data=st.data(), frac=st.fractions(0, 1))
    def payout(self, data, frac):
        kind, who = data.draw(st.sampled_from(self.payable()))
        bal = self.balance(kind, who)
        amount = mr.q(bal * Decimal(frac.numerator) / Decimal(frac.denominator))
        if amount <= 0:  # services.payouts refuses zero and anything above the balance
            return
        self.post(mr.payout_lines(kind, who, amount))
        self.payouts += amount

    @invariant()
    def books_balance(self):
        assert sum((d for d, _ in self.bal.values()), mr.ZERO) == sum((c for _, c in self.bal.values()), mr.ZERO)

    def sellers_owe(self) -> Decimal:
        """What sellers who bore a delivery fee owe the platform (their payable went negative): it is recovered from their next sale."""
        return sum((-b for b in (self.balance(K.SELLER_PAYABLE, w) for w in ("s0", "s1")) if b < 0), mr.ZERO)

    @invariant()
    def no_money_created(self):
        expense = self.balance(K.PLATFORM_EXPENSE)
        escrow = self.balance(K.PLATFORM_ESCROW)
        assert escrow == self.cash_in - self.payouts - self.refunds_paid  # the reconciliation identity
        # out never exceeds in, plus what the platform chose to pay, plus what a seller who bore the fee still owes it
        assert self.payouts + self.refunds_paid <= self.cash_in + expense + self.sellers_owe()

    @invariant()
    def accounts_stay_sane(self):
        for (kind, owner), (d, c) in self.bal.items():
            if kind not in (K.SELLER_PAYABLE, K.PLATFORM_ESCROW):  # a seller who bore a fee may owe the platform ...
                assert mr.signed_balance(kind, d, c) >= 0, (kind, owner)
        # ... and until that is recovered the escrow holds that much less than it has promised out (decision 41, docs/09): never more
        assert self.balance(K.PLATFORM_ESCROW) + self.sellers_owe() >= 0, "escrow short by more than sellers owe"
        for o in self.orders:
            held = self.balance(K.BUYER_FUNDS, o["buyer"])
            assert held >= 0
            if o["status"] in (S.COMPLETED, S.REFUNDED):
                assert self.held(o) == 0, "finished order still holds money"
        per_buyer = defaultdict(Decimal)
        for o in self.orders:
            per_buyer[o["buyer"]] += self.held(o)
        for b, held in per_buyer.items():
            assert self.balance(K.BUYER_FUNDS, b) == held


LedgerMachine.TestCase.settings = settings(max_examples=200, stateful_step_count=50, deadline=None, suppress_health_check=[HealthCheck.too_slow])
TestLedgerMachine = LedgerMachine.TestCase
