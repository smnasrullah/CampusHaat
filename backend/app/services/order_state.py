"""Order state machine -- pure logic, no DB. Every transition in the system goes through `check_transition`.

                       ┌────────── pickup ───────────┐
 PLACED ─accept→ (DELIVERY) AWAITING_COURIER_SELECTION │
   │                │ buyer selects offer              │
   │                ▼                                  │
   │        AWAITING_FEE_PAYMENT ⇄ FEE_VERIFYING       │  (back: TrxID rejected / checkout failed)
   │                │ admin verifies TrxID, or         │
   │                │ system: bKash API confirms       │
   │                ▼                                  ▼
   │        COURIER_ASSIGNED → PICKED_UP → OUT_FOR_DELIVERY → DELIVERED → COMPLETED
   │          │ admin cancel                                  │ buyer      (held money released:
   │          ▼ (refund opened, courier unpaid)               ▼             courier/seller payable)
   │        CANCELLED                                      DISPUTED → REFUNDED (only via refund approval)
   └─ accept (PICKUP) → SELLER_ACCEPTED → READY_FOR_PICKUP → COMPLETED

Money side effects (order_service.apply_transition, same DB transaction):
  FEE_VERIFYING → COURIER_ASSIGNED   payment posted to the ledger (services/payments.py, services/gateway_payments.py)
  * → COMPLETED                      held money released (services/ledger.py settle_order)
  * → CANCELLED with money held      refund request opened (services/refunds.py), admin approves

Timers (services/scheduled.py): AWAITING_FEE_PAYMENT → CANCELLED after UNPAID_ORDER_HOURS without a payment;
DELIVERED → COMPLETED after AUTO_COMPLETE_HOURS without a dispute.
  DISPUTED → REFUNDED                posted by refund approval only
"""
from app.core.errors import bad_request, forbidden
from app.models.enums import Fulfillment, OrderStatus as S

BUYER, SELLER, COURIER, ADMIN, SYSTEM = "buyer", "seller", "courier", "admin", "system"

# (from, to) -> actors allowed to perform it
TRANSITIONS: dict[tuple[S, S], set[str]] = {
    (S.PLACED, S.SELLER_ACCEPTED): {SELLER},
    (S.PLACED, S.AWAITING_COURIER_SELECTION): {SELLER},  # accept on a DELIVERY order
    (S.PLACED, S.SELLER_REJECTED): {SELLER},
    (S.PLACED, S.CANCELLED): {BUYER, ADMIN},
    (S.SELLER_ACCEPTED, S.READY_FOR_PICKUP): {SELLER},
    (S.SELLER_ACCEPTED, S.CANCELLED): {BUYER, SELLER, ADMIN},
    (S.READY_FOR_PICKUP, S.COMPLETED): {SELLER, BUYER, ADMIN},
    (S.READY_FOR_PICKUP, S.CANCELLED): {BUYER, SELLER, ADMIN},
    (S.AWAITING_COURIER_SELECTION, S.AWAITING_FEE_PAYMENT): {BUYER},
    (S.AWAITING_COURIER_SELECTION, S.CANCELLED): {BUYER, SELLER, ADMIN},
    (S.AWAITING_FEE_PAYMENT, S.AWAITING_COURIER_SELECTION): {BUYER, SYSTEM},  # change courier / timeout
    (S.AWAITING_FEE_PAYMENT, S.FEE_VERIFYING): {BUYER},
    (S.AWAITING_FEE_PAYMENT, S.CANCELLED): {BUYER, ADMIN, SYSTEM},  # SYSTEM = unpaid too long (scheduler)
    # ADMIN = manual TrxID verified; SYSTEM = provider API confirmed it (services/gateway_payments.py)
    (S.FEE_VERIFYING, S.COURIER_ASSIGNED): {ADMIN, SYSTEM},
    # ADMIN = TrxID rejected; SYSTEM = provider checkout cancelled / failed / expired (buyer was not charged)
    (S.FEE_VERIFYING, S.AWAITING_FEE_PAYMENT): {ADMIN, SYSTEM},
    (S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER): {COURIER},
    (S.COURIER_ASSIGNED, S.CANCELLED): {ADMIN},
    (S.PICKED_UP_BY_COURIER, S.OUT_FOR_DELIVERY): {COURIER},
    (S.OUT_FOR_DELIVERY, S.DELIVERED): {COURIER},
    (S.DELIVERED, S.COMPLETED): {BUYER, SYSTEM, ADMIN},
    (S.DELIVERED, S.DISPUTED): {BUYER},
    (S.DISPUTED, S.COMPLETED): {ADMIN},
    (S.DISPUTED, S.REFUNDED): {ADMIN},
}

TERMINAL = {S.SELLER_REJECTED, S.CANCELLED, S.COMPLETED, S.REFUNDED}
# statuses where reserved stock must go back to the listing. Not REFUNDED: that happens after delivery, the buyer
# has the item (and may keep it on a partial refund), so the seller re-lists by hand if it comes back.
RESTOCK_ON = {S.SELLER_REJECTED, S.CANCELLED}


def check_transition(current: S, to: S, actor: str, fulfillment: Fulfillment) -> None:
    allowed = TRANSITIONS.get((current, to))
    if allowed is None:
        raise bad_request("invalid_transition", f"{current.value} -> {to.value} is not allowed")
    if actor not in allowed:
        raise forbidden("not_allowed_for_actor", f"{actor} cannot do {current.value} -> {to.value}")
    # fulfillment-specific guards
    if to == S.READY_FOR_PICKUP and fulfillment != Fulfillment.PICKUP:
        raise bad_request("not_a_pickup_order")
    if to == S.SELLER_ACCEPTED and fulfillment != Fulfillment.PICKUP:
        raise bad_request("use_delivery_flow", "Delivery orders go to courier selection after accept")
    if to == S.AWAITING_COURIER_SELECTION and current == S.PLACED and fulfillment != Fulfillment.DELIVERY:
        raise bad_request("not_a_delivery_order")
