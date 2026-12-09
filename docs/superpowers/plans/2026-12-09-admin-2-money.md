# Admin console, part 2 (money) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin can check every payment, undo a payout that never arrived, see one order's whole money story, and
follow each reconciliation problem to its record.

**Architecture:** Extends the existing admin money routes (`api/routers/admin.py`), services (`payouts`,
`reconciliation`, `order_service`) and screens (`pages/admin/AdminPages.tsx`). A payout reversal is a new ledger
transaction kind that mirrors the payout, so the reconciliation identity holds without changing its formula. First the
admin-only words leave the first-load bundle, which has 24 bytes left.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, Alembic, pytest; React 19, TanStack Query, vitest + msw.

**Spec:** `docs/superpowers/specs/2026-12-09-admin-console-design.md`, section 2 (and the part 1 leftover "code for
reversing a payout", `docs/09` decision 43).

## Global Constraints
- Money is `Decimal`; money logic in `services/`; every money POST takes an `Idempotency-Key` (`idem.begin/finish`).
- Order state changes only through `services/order_state.py` / `order_service.apply_transition`; a change of what a
  transition needs updates `docs/03-WORKFLOWS.md` and its tests.
- Never edit an applied migration: the new columns come in `0022`. Enums are stored as text (`enum_type`), so a new
  enum value needs no migration.
- No PII in logs or CSV; the payer's sender number is never shown in the queue (it stays behind the existing audited
  views).
- Every new string in bn and en. Admin-only strings go in `i18n/audit.{bn,en}.json`; a string a courier or seller sees
  (a notification) goes in `bn.json` / `en.json`. First-load JS < 250 kB gz (`npm run budget`).
- Every new endpoint: `AdminUser` (or a tighter variant), schema validation, audit row, tests (part 1's route matrix
  picks new routes up by itself).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Backend: `backend/.venv/Scripts/python`;
  vitest from PowerShell after `Set-Location -LiteralPath 'D:\Git\CampusHaat\frontend'`. Write files with LF endings.

## Review Focus
1. A payout reversed twice (double click, two admins, a retry with a new key) moves money once. → Task 5
2. After a reversal the payee shows up in "due" again with the right amount, and paying them again is a normal payout
   (it counts towards the ৳5,000 code threshold). → Task 5
3. Reconciliation is clean after a payout, its reversal and the re-payment. → Task 5
4. An admin who is the order's buyer, seller or courier still cannot complete its dispute (with a reason now). → Task 3
5. The shell (nav, palette, shortcuts) shows real words, not keys, for an admin before any admin page has loaded. → Task 1

---

### Task 1: Admin words leave the first-load bundle

**Files:** Modify `frontend/src/i18n/{bn,en}.json`, `frontend/src/i18n/audit.{bn,en}.json`,
`frontend/src/pages/admin/shared.tsx`, `frontend/src/pages/admin/AdminOverview.tsx`,
`frontend/src/features/messenger/AdminSupport.tsx`. Create `frontend/src/i18n/split.test.ts`.

**Interfaces:** `admin.console`, `admin.orders`, `admin.createAdmin`, `admin.payeeKind.*` and
`admin.support.quick.label` stay in the main files (the shell, palette, shortcuts, composer and wallet use them; the
list is `KEEP_IN_MAIN` in the test). Every other `admin.*` key moves, with its value unchanged, into
`audit.{bn,en}.json` under `admin`.

- [ ] **Step 1: Test** `split.test.ts`: (a) the flattened `admin.*` keys of `bn.json` and of `en.json` are exactly
  `KEEP_IN_MAIN` (`payeeKind` counted by its children); (b) every literal `admin.…` key found by a regex over the
  non-test `src/**/*.{ts,tsx}` files exists in main ∪ audit, in both languages.
- [ ] **Step 2:** Run. Expected: FAIL (bn.json still holds them).
- [ ] **Step 3:** Move the keys with a Python script (`encoding="utf-8", newline="\n"`, `json.dumps(..., ensure_ascii=False,
  indent=2)` + trailing newline, key order kept). Add `import '@/i18n/audit';` to `shared.tsx`, `AdminOverview.tsx`
  and `AdminSupport.tsx`.
- [ ] **Step 4:** Run the test, `npm run i18n`, all `src/pages/admin` and `src/features/messenger` tests, `npx tsc
  --noEmit`, `npm run build; npm run budget`. Expected: PASS; record the new free room (bytes) in the commit message.
- [ ] **Step 5:** Commit `perf(admin): admin-only words load with the admin screens`.

### Task 2: The payment queue says whose payment it is

**Files:** Modify `backend/app/schemas/api.py`, `backend/app/api/routers/admin.py` (`payments_to_verify`),
`frontend/src/lib/api.ts` (type), `frontend/src/pages/admin/AdminPages.tsx` (`AdminPayments`), `i18n/audit.*`. Test
`backend/tests/test_admin_money.py` (create), `frontend/src/pages/admin/AdminPayments.test.tsx` (create).

**Interfaces:** `AdminPaymentOut(PaymentOut)` adds `order_no: str | None`, `payer_name: str`,
`earlier_rejections: list[RejectedTrxOut]` where `RejectedTrxOut(trx_id: str | None, reason: str | None,
at: datetime)` = this order's earlier REJECTED payments, oldest first. Two queries for the page (payments joined with
order and payer; one query for the rejections of those orders), not one per row.

- [ ] **Step 1: Tests.** Backend: a submitted fee payment shows `order_no`, the buyer's `payer_name`, empty
  `earlier_rejections`; after an admin rejects one payment and the buyer submits again, the new row lists the rejected
  TrxID and reason; `count_queries` (conftest fixture) shows the same number of queries for 1 and 3 payments.
  Web (msw): the row shows payer, order number as a link to `/admin/orders/{order_id}`, an age badge from `created_at`,
  and "Rejected before: {{trx}}" when `earlier_rejections` is not empty.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3:** Implement. Age: whole minutes / hours / days since `created_at` via `Intl.RelativeTimeFormat` in the
  current language (no new helper file if `lib/sla.ts` has none that fits; put a small `ageLabel(iso, now)` in
  `pages/admin/shared.tsx` and test it there).
- [ ] **Step 4:** Run with `tests/test_money.py tests/test_gateway*.py`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): the payment queue shows order, payer, age and earlier rejections`.

### Task 3: Completing a dispute needs a reason

**Files:** Modify `backend/app/schemas/api.py` (`DisputeCompleteIn(reason: str = Field(min_length=3, max_length=500))`),
`backend/app/api/routers/admin.py` (`resolve_dispute`), existing tests that call `resolve-dispute`,
`frontend/src/pages/admin/AdminPages.tsx` (`AdminOrders`: `ReasonModal` before sending), `docs/03-WORKFLOWS.md`.
Test `test_admin_money.py`.

**Interfaces:** `POST /admin/orders/{id}/resolve-dispute` body `{reason}`; the reason is the `OrderEvent.note`
(`"dispute resolved: completed — {reason}"`) and the audit `reason`. The idempotency payload is the body.

- [ ] **Step 1: Tests.** No body → 422; reason "ok" (too short) → 422; with a reason → `completed`, the newest
  `OrderEvent.note` contains it, audit `admin.dispute_resolved` has `reason`; an admin who is the order's buyer → 403
  `cannot_decide_own_order` even with a reason.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; update callers in `backend/tests` (`grep -rn resolve-dispute backend/tests e2e`) to send a
  reason; web: "Complete order" opens `ReasonModal` (title `admin.completeOrder`), sends `{reason}`.
- [ ] **Step 4:** Run `tests/test_admin_money.py tests/test_money.py tests/test_orders*.py`, admin web tests,
  `cd e2e && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): completing a disputed order needs a reason`.

### Task 4: One order's whole money story

**Files:** Modify `backend/app/api/routers/admin.py`, `backend/app/schemas/api.py`,
`frontend/src/App.tsx` (route `admin/orders/:id`), `frontend/src/pages/admin/AdminPages.tsx` (export
`AdminOrderDetail`; list rows link to it), `i18n/audit.*`. Tests `test_admin_money.py`,
`frontend/src/pages/admin/AdminOrderDetail.test.tsx`.

**Interfaces:** `GET /admin/orders/{order_id}` → `AdminOrderDetailOut { order: OrderOut, payments: list[AdminPaymentOut],
refunds: list[RefundOut], held: Decimal }` (`held` = `ledger.held_for_order`); 404 `order_not_found`. Audited
`admin.order_viewed` (the page shows names). Web page: header (number, status, amounts, `held`), the event timeline
(reuse `Timeline` from `pages/user/OrderPages.tsx`), payments (with Task 2's fields), refunds, and the actions the list
has today (complete with reason, propose refund) when they apply.

- [ ] **Step 1: Tests.** Backend: detail of a paid, delivered order lists its payment and `held` equal to the fee;
  unknown id → 404; a user token → 403 (covered by the matrix; assert once here). Web: renders the timeline entries in
  order, a payment row, and "Complete order" only for `disputed`; the order number in `AdminOrders` links to the page.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; lazy route in the existing `adminM` chunk (`pick(adminM, 'AdminOrderDetail')`).
- [ ] **Step 4:** Run both, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): order detail with timeline, payments and refunds`.

### Task 5: Reverse a payout that never arrived

**Files:** Create `backend/alembic/versions/0022_payout_reversal.py`; modify `backend/app/models/order.py` (`Payout`),
`backend/app/models/enums.py` (`LedgerTxnKind.PAYOUT_REVERSED = "payout_reversed"`),
`backend/app/services/money_rules.py`, `backend/app/services/payouts.py`, `backend/app/services/reconciliation.py`,
`backend/app/services/notification_targets.py`, `backend/app/schemas/api.py`, `backend/app/api/routers/admin.py`,
`frontend/src/i18n/{bn,en}.json` (`notice.payout_failed`), `i18n/audit.*` (`notice.payout_reversed`,
`auditAction.admin.payout_reversed`, errors). Test `test_admin_money.py`.

**Interfaces:**
- `Payout` gains `failed_reason: Text | None`, `failed_at: UTCDateTime | None`, `failed_by: Uuid | None` (migration
  0022 adds the three nullable columns; downgrade drops them).
- `mr.payout_reversal_lines(kind, payee_id, amount)` = the payout's lines mirrored (credit the payable, debit escrow).
- `payouts.reverse_payout(db, admin: User, payout_id: uuid.UUID, reason: str) -> Payout`: lock the payee's ledger
  account (`ledger.get_account(..., lock=True)`), then re-read the payout (`populate_existing`); not PAID → 400
  `payout_not_paid`; set FAILED + the three fields; `ledger.post(PAYOUT_REVERSED, f"payout-reversed:{id}", ...,
  payout_id=id)`; `notify(payee, "payout_failed", amount=...)` (no reason: it may be internal);
  `notify_admins(db, "payout_reversed", amount=..., payout_id=...)`. The TrxID stays in `used_trx_ids`.
- `POST /admin/payouts/{payout_id}/fail` body `PayoutFailIn(reason: 3..500, totp_code: str 6..8, required)`, money
  route: `idem.stored` → `require_totp(..., "admin.step_up_failed")` → `idem.begin` (hash without `totp_code`) →
  service → audit `admin.payout_reversed` (amount, reason) → 200 `PayoutOut`.
- `PayoutOut` gains `status`, `failed_reason`, `failed_at`.
- Reconciliation: a FAILED payout without a `PAYOUT_REVERSED` transaction → issue `payout_reversal_not_posted`.
- Notification targets: `payout_failed` → `wallet` (add to `_WALLET`); `payout_reversed` → new `admin_payouts`
  target `/admin/payouts`, `_admin` check.

- [ ] **Step 1: Tests** (setup from `tests/money_flow.py`, as in part 1's payout test).
  - Pay a courier 120 → reverse with reason and code → 200, status `failed`, courier balance back to 120, `/admin/payouts/due`
    lists them again with 120, reconciliation `ok`; paying again with a new TrxID works and recon stays `ok`.
  - Reversing it again (new key, new code) → 400 `payout_not_paid`; same key + same body → the stored 200; only one
    `PAYOUT_REVERSED` transaction exists.
  - No code → 422; wrong code → 403 `invalid_code`, payout still `paid`; reusing the reversed payout's TrxID for a
    new payout → 400 `trx_already_used`.
  - The courier has a `payout_failed` notification leading to the wallet; admins have `payout_reversed` leading to
    `/admin/payouts`; the payee's payout list shows `failed`.
  - The new payout counts towards the 24-hour code threshold, the failed one does not (threshold 100: pay 60, reverse,
    pay 60 without code → 201).
  - Migration: `tests/test_migrations*.py` pattern (grep for the existing upgrade/downgrade test) covers 0022.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run with `tests/test_money.py tests/test_ledger*.py tests/test_reconciliation*.py tests/test_migration*.py
  tests/test_notification*.py`; `npm run i18n`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): reverse a payout that never arrived`.

### Task 6: Payout history with "Mark failed"

**Files:** Modify `frontend/src/pages/admin/AdminPages.tsx` (`AdminPayouts`: a "Recent payouts" table from
`GET /admin/payouts`), `frontend/src/lib/api.ts` (`Payout` type), the payee's wallet payout list (find with
`grep -rn "payouts.map\|wallet.payouts" frontend/src/pages`), `i18n/*`. Test `frontend/src/pages/admin/AdminPayouts.test.tsx`.

**Interfaces:** "Mark failed" opens a dialog with `ReasonModal`'s reason field plus `OtpInput`; it posts
`{reason, totp_code}` with `money: true` through `useAct`. Failed rows show a `failed` badge and the reason (admin);
the payee's wallet shows "Failed" without the reason.

- [ ] **Step 1: Tests** (msw): a paid row has "Mark failed"; the dialog's submit stays disabled until a 3-character
  reason and six digits; it sends both with an `Idempotency-Key`; on success the row shows `failed`; a failed row has
  no button; `invalid_code` keeps the dialog open with the error and clears the code.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run admin and wallet tests, `npx tsc --noEmit`, `npm run i18n`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): mark a payout failed from its history`.

### Task 7: Reconciliation issues lead to their records

**Files:** Modify `backend/app/services/reconciliation.py` (each issue gains `target: {"type", "id"} | None`),
`frontend/src/pages/admin/AdminPages.tsx` (`AdminReconciliation`), `i18n/audit.*`. Tests
`backend/tests/test_admin_money.py`, `frontend/src/pages/admin/AdminReconciliation.test.tsx`.

**Interfaces:** `target.type` ∈ `order` (id = order id, also for the issues that today carry `order_no` as `ref`),
`payment`, `payout`, `refund`, `ledger_txn`, `ledger_account` (no page: shown as text). Web: link map
`order → /admin/orders/{id}`, `payment → /admin/payments?item={id}`, `payout → /admin/payouts?item={id}`,
`refund → /admin/refunds?item={id}`; the escrow card shows the difference (`escrow_balance − expected_escrow`) when it is
not zero; each issue code has words (`admin.recon.issue.<code>`). The `?item=` lists highlight and scroll to the row
(part 5 adds the same for notifications; here only these three lists, in `AdminTable` via a `highlight` prop).

- [ ] **Step 1: Tests.** Backend: force a `payment_not_posted` (insert a VERIFIED payment without a transaction, as
  the existing reconciliation test does — grep `payment_not_posted` in `backend/tests`) and assert its `target`;
  a `finished_order_holds_money` issue carries the order id. Web: an issue row links to the right path; the escrow card
  shows "Difference ৳…"; `/admin/payouts?item=X` marks row X (`aria-current="true"`).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement (keep `ref` and `detail` as they are: the CSV and older readers use them).
- [ ] **Step 4:** Run `tests/test_admin_money.py tests/test_reconciliation*.py tests/test_money.py`, admin web tests.
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): reconciliation issues link to their records`.

### Task 8: Docs and the whole check

**Files:** Modify `docs/03-WORKFLOWS.md` (dispute completion reason; payout reversal), `docs/06-SECURITY.md` (the
reversal's code, audit and notifications), `docs/09-ROADMAP-AND-OPEN-DECISIONS.md` (decision 43: remove "code for
reversing a payout" from the leftovers), `docs/02-DATA-MODEL*` or wherever `payouts` columns are listed (grep).

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** `make lint test build` (backend in the background) and `npm run budget`. Expected: all pass; paste
  the summary lines.
- [ ] **Step 3:** Commit `docs(admin): money part of the admin console`.
