# Phase 5 — Real bKash / Nagad payment verification
**Model:** Opus 5.5 or Fable 5.2 — **use plan mode**

## Role
Payments integration engineer.

## Goal
Replace "admin eyeballs the TrxID" with API verification where the provider allows it, keeping manual verification as a fallback.

## Technology
bKash Tokenized Checkout API and Nagad Payment Gateway (merchant accounts and sandbox credentials come from me — **do not invent endpoints; read the official docs and ask me when unsure**), httpx, webhooks with signature verification.

## Instructions
1. Define `PaymentProvider` interface (`create_payment`, `execute/verify`, `query`, `refund`) and implement `ManualProvider` (today's flow), `BkashProvider`, `NagadProvider`.
2. Credentials only via env/secret store; never log request bodies containing tokens or numbers.
3. Webhook/callback endpoint: verify signature, idempotent, confirm amount + merchant + currency against the order before marking paid. Also poll `query` as a safety net for lost webhooks.
4. Sandbox integration tests behind a marker (`pytest -m sandbox`) skipped in CI without credentials; unit tests with recorded fixtures.
5. Keep manual TrxID path switchable per method (`PAYMENT_MODE=manual|api`).
6. Payouts to couriers: if the provider's disbursement API is not available to us, keep admin-recorded payouts but add CSV batch export for bulk send.

## Done when
Sandbox payment completes an order end-to-end in browser; replayed/forged webhooks are rejected in tests.
