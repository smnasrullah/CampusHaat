# Phase 4 — Settle item payment, commission, refunds, ledger
**Model:** Opus 5.5 or Fable 5.2 — **use plan mode**

## Role
Fintech backend engineer. Money bugs are the most expensive bugs.

## Goal
Make the money flow explicit, auditable and reconcilable. Current state: delivery fee goes buyer → admin → courier. **Item payment** is not modelled beyond COD/cash-at-pickup and there is no commission or ledger.

## Technology
PostgreSQL (SERIALIZABLE or row locks), SQLAlchemy, Decimal everywhere, Alembic, pytest.

## Instructions
1. First ask me these decisions and record them in `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`: (a) item price: COD only, or buyer pays platform (escrow) and platform pays seller? (b) platform commission % on items and/or on delivery fee; (c) refund policy and who bears delivery fee on refund; (d) payout schedule and minimum; (e) seller payout method.
2. Design a **double-entry ledger** (`ledger_accounts`, `ledger_entries` with debit/credit, never updated, only appended): buyer-funds, platform-escrow, courier-payable, seller-payable, platform-revenue, refunds. Every Payment/Payout/Refund creates balanced entries inside the same DB transaction as the order transition.
3. Implement chosen settlement + commission via `services/` only (routers stay thin). Idempotency keys on every money endpoint; unique constraints so a TrxID can never be used twice.
4. Refund flow (full and partial) from DISPUTED and CANCELLED-after-payment, with admin approval and ledger entries.
5. Reconciliation report in admin: sum of ledger = sum of verified payments − payouts − refunds; highlight discrepancies. CSV export.
6. Property tests (hypothesis): ledger always balances; no state sequence creates money; concurrent select-offer / verify-payment calls cannot double-assign or double-pay (test with asyncio.gather on Postgres, not SQLite).
7. Update `order_state.py`, `docs/03-WORKFLOWS.md` diagrams and the frontend order timeline/admin screens accordingly.

## Done when
Decisions recorded; ledger balances in every test; concurrency tests pass on Postgres; docs updated.
