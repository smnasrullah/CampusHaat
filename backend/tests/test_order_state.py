import itertools

import pytest

from app.core.errors import AppError
from app.models.enums import Fulfillment, OrderStatus as S
from app.services import order_state as st

D, P = Fulfillment.DELIVERY, Fulfillment.PICKUP


def ok(a, b, actor, f=D):
    st.check_transition(a, b, actor, f)


def test_happy_path_delivery():
    path = [
        (S.PLACED, S.AWAITING_COURIER_SELECTION, "seller"),
        (S.AWAITING_COURIER_SELECTION, S.AWAITING_FEE_PAYMENT, "buyer"),
        (S.AWAITING_FEE_PAYMENT, S.FEE_VERIFYING, "buyer"),
        (S.FEE_VERIFYING, S.COURIER_ASSIGNED, "admin"),
        (S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER, "courier"),
        (S.PICKED_UP_BY_COURIER, S.OUT_FOR_DELIVERY, "courier"),
        (S.OUT_FOR_DELIVERY, S.DELIVERED, "courier"),
        (S.DELIVERED, S.COMPLETED, "buyer"),
    ]
    for a, b, actor in path:
        ok(a, b, actor)


def test_happy_path_pickup():
    ok(S.PLACED, S.SELLER_ACCEPTED, "seller", P)
    ok(S.SELLER_ACCEPTED, S.READY_FOR_PICKUP, "seller", P)
    ok(S.READY_FOR_PICKUP, S.COMPLETED, "buyer", P)


@pytest.mark.parametrize(
    "a,b,actor",
    [
        (S.PLACED, S.COMPLETED, "buyer"),  # skipping states
        (S.FEE_VERIFYING, S.COURIER_ASSIGNED, "buyer"),  # buyer must not verify own payment
        (S.FEE_VERIFYING, S.COURIER_ASSIGNED, "courier"),
        (S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER, "buyer"),
        (S.DELIVERED, S.COMPLETED, "seller"),
        (S.OUT_FOR_DELIVERY, S.DELIVERED, "admin"),  # only the courier confirms delivery
        (S.COMPLETED, S.CANCELLED, "admin"),  # terminal
    ],
)
def test_forbidden_transitions(a, b, actor):
    with pytest.raises(AppError):
        ok(a, b, actor)


def test_fulfillment_guards():
    with pytest.raises(AppError):
        ok(S.PLACED, S.SELLER_ACCEPTED, "seller", D)  # delivery orders must use courier selection
    with pytest.raises(AppError):
        ok(S.SELLER_ACCEPTED, S.READY_FOR_PICKUP, "seller", D)
    with pytest.raises(AppError):
        ok(S.PLACED, S.AWAITING_COURIER_SELECTION, "seller", P)


def test_terminal_states_have_no_exit():
    for term, to in itertools.product(st.TERMINAL, S):
        if term == S.COMPLETED and to in ():  # nothing leaves a terminal state
            continue
        assert (term, to) not in st.TRANSITIONS


def test_refund_does_not_restock_and_only_admin_refunds():
    # after delivery the buyer has the item (and keeps it on a partial refund): no phantom stock
    assert S.REFUNDED not in st.RESTOCK_ON and {S.CANCELLED, S.SELLER_REJECTED} <= st.RESTOCK_ON
    assert st.TRANSITIONS[(S.DISPUTED, S.REFUNDED)] == {st.ADMIN}
    for actor in ("buyer", "seller", "courier", "system"):
        with pytest.raises(AppError):
            ok(S.DISPUTED, S.REFUNDED, actor)


def test_provider_confirmed_payment_is_a_system_transition():
    """Phase 5: the bKash API confirms (or gives up) a payment as SYSTEM; buyer, seller and courier still cannot."""
    ok(S.FEE_VERIFYING, S.COURIER_ASSIGNED, "system")
    ok(S.FEE_VERIFYING, S.AWAITING_FEE_PAYMENT, "system")
    assert st.TRANSITIONS[(S.FEE_VERIFYING, S.COURIER_ASSIGNED)] == {st.ADMIN, st.SYSTEM}
    for actor in ("buyer", "seller", "courier"):
        for to in (S.COURIER_ASSIGNED, S.AWAITING_FEE_PAYMENT):
            with pytest.raises(AppError):
                ok(S.FEE_VERIFYING, to, actor)


def test_only_the_system_timer_joins_buyer_and_admin_in_cancelling_an_unpaid_order():
    assert st.TRANSITIONS[(S.AWAITING_FEE_PAYMENT, S.CANCELLED)] == {st.BUYER, st.ADMIN, st.SYSTEM}
    ok(S.AWAITING_FEE_PAYMENT, S.CANCELLED, "system")
    for actor in ("seller", "courier"):
        with pytest.raises(AppError):
            ok(S.AWAITING_FEE_PAYMENT, S.CANCELLED, actor)
    with pytest.raises(AppError):  # never while a payment is being checked
        ok(S.FEE_VERIFYING, S.CANCELLED, "system")


def test_cancel_after_payment_is_admin_only():
    """Money is held from COURIER_ASSIGNED on; only an admin may cancel then (it opens a refund)."""
    ok(S.COURIER_ASSIGNED, S.CANCELLED, "admin")
    for actor in ("buyer", "seller", "courier"):
        with pytest.raises(AppError):
            ok(S.COURIER_ASSIGNED, S.CANCELLED, actor)


def test_every_status_is_reachable_or_initial():
    reachable = {S.PLACED} | {b for (_, b) in st.TRANSITIONS}
    assert set(S) - reachable == set()
