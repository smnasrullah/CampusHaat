---
name: campushaat-order-state
description: Use whenever touching CampusHaat orders - order status, transitions, delivery offers, fee payment verification, payouts, restocking, disputes, or order endpoints.
---

# Order state changes

## Read first
1. `backend/app/services/order_state.py` - the allowed `(from, to)` pairs and actors, `TERMINAL`, `RESTOCK_ON`, fulfillment guards.
2. `backend/app/services/order_service.py` - `apply_transition` and its side effects.
3. `docs/03-WORKFLOWS.md` sections 4-6.

## Rules
- Change `order.status` only through `order_service.apply_transition`, which calls `check_transition`. Never assign it in a router.
- Routers stay HTTP only; money logic lives in `services/`. Money is `Decimal`, never float.
- Every order route checks that the caller belongs to the order (buyer, seller, assigned courier or admin) and has a test for the outsider case.
- A buyer or courier never verifies their own payment or releases their own payout.

## When a transition changes, update all of these together
- [ ] `TRANSITIONS` / guards / `TERMINAL` / `RESTOCK_ON` in `order_state.py`, and its module docstring diagram
- [ ] `docs/03-WORKFLOWS.md` mermaid diagrams
- [ ] `backend/tests/test_order_state.py` - the allowed path and a forbidden actor
- [ ] a new status: new Alembic migration if needed, plus labels in `en.json` and `bn.json`
- [ ] a new error `code`: `errors.<code>` in both locale files

## Verify
`cd backend && pytest -q && ruff check .` and show the output.
