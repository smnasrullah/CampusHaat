# Security pass: the delivery account (Phase 23-2), 2026-12-08

Scope: everything Phase 23-2 added or changed for `delivery` accounts on branch `feat/role-delivery`: the courier
router (`routers/delivery.py`) and service (`services/courier.py`, `services/courier_earnings.py`), the delivery address,
the 4-digit handoff code, availability and working hours, profile editing, the offline queue, courier notifications, the
earnings CSV, and the onboarding / sign-in reasons. Focus asked for by the phase: **privacy of the buyer** and the
**handoff**.

Method: read every new or changed route and service against `docs/06-SECURITY.md` and the project checklist
(`.claude/skills/campushaat-security-review`); followed each piece of buyer data from where it is stored to every place
a courier can read it; a failing test first for each fix.

**Limit:** done by an AI assistant that also wrote the code under review (on a stronger model for this step). It is not
an independent penetration test; that is still required before real users (docs/09).

## Result
No critical, high or medium finding. **1 low, fixed** with a regression test. 5 accepted risks, written down below.

| ID | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| D1 | Low | `GET /delivery/me`, `/delivery/my-jobs`, `/delivery/my-payouts` and `/delivery/rules` had no rate limit (every other courier route has a per-account one; the phase rule is "every endpoint rate limited"). | Per-account limits: 120/min (me, jobs), 60/min (payouts, rules). Per account, not per IP, because couriers share mobile-carrier addresses. | `test_every_courier_read_is_rate_limited_too` |

## What a courier can read, step by step
| Order status | The courier sees | Not shown |
|---|---|---|
| `awaiting_courier_selection` (a request in their areas) | items, quantities, categories, pickup and drop **district**, item total, their own offer, a fee range only when ≥ 5 real deliveries exist between those districts | buyer, seller, note, address, other couriers' offers |
| `awaiting_fee_payment`, `fee_verifying` (picked, not paid) | the order | buyer's note, other people's timeline notes |
| `courier_assigned` → `out_for_delivery` | the order with the buyer's note; the address **on demand** | other people's timeline notes |
| `delivered` and after, cancelled, reassigned | the order without the address | address: `409 address_not_available`; another courier's order: `404` |

## Checked, nothing found
- **Access and IDOR.** Every route in `routers/delivery.py` depends on `CourierUser` (approved, active delivery account).
  Offers: an order outside the courier's served districts answers `404 order_not_found` (`require_served`), like no
  order. Withdraw: filtered by `courier_id` in SQL. Steps, address, codes: `order.courier_id == courier.id`. Buyer's
  code: `buyer_id` only. Earnings, payouts and jobs are filtered by the signed-in courier in SQL. Outsider tests:
  `test_nobody_else_reads_the_address`, `test_another_couriers_offer_cannot_be_withdrawn_…`,
  `test_only_the_assigned_courier_moves_the_order`, `test_another_courier_cannot_try_codes`,
  `test_nobody_reads_another_couriers_earnings`.
- **Delivery address.** Decrypted in one function (`courier.delivery_address`), only for the assigned courier while the
  job runs; never part of `OrderOut`; `Cache-Control: no-store`; each read audited as `order.address_viewed` without the
  text; rate limited 30/min. In the browser it is held in memory only (TanStack query with `gcTime: 0`); the service
  worker caches only public reference data (`frontend/vite.config.ts`, areas / institutions / categories); the offline
  queue never stores it.
- **Handoff code.** Derived as HMAC(server key, order id) → 4 digits, so nothing new is stored and no table can leak it.
  Only the buyer receives it (`GET /orders/{id}/handoff-code`, `no-store`, rate limited), only while the job runs.
  Compared in constant time; a wrong step is refused **before** a try is counted; tries are counted in the shared store
  (Redis in production, fails closed) and, on PostgreSQL, attempts on one order are serialised by the order row lock.
  After 5 wrong tries entry locks (`429 handoff_code_locked`); a guess succeeds with probability 5 / 10 000.
- **Nothing personal leaves the app.** The new notices (`courier_request`, `pickup_ready`, `rules_updated`,
  `order_disputed`, `courier_auto_off`) carry an order number or nothing; new-request notices go only to approved,
  active, on-duty couriers whose served districts include the pickup or drop (the same rule as their request list), and
  by push only, never email. Links are built server-side from the registry (`/delivery/...`).
- **Logs and audit.** New audit actions: `order.address_viewed`, `delivery.profile_updated` (names of the changed
  fields, never values), the courier's step transitions. No address, note, code or phone number is logged. The
  timeline note records `handoff: code` or `handoff: no code: <reason>`; the reason is the courier's own words, shown to
  the buyer and admin, and limited to 200 characters.
- **Sign-in reasons.** A closed account's reason is returned only after the correct password (`services/signin.py`:
  `check_account_open` runs after `verify_password`), so it is no enumeration oracle. `GET /kyc/status` returns the
  admin's approval reason to the account owner only.
- **Earnings CSV.** Only our own values: order numbers (`CH-…`), provider TrxIDs (validated `^[A-Za-z0-9]+$` on entry),
  dates and positive amounts, so no cell can start a spreadsheet formula. No names, numbers or addresses. `no-store`,
  10/min.
- **Input validation.** `DeliveredIn.code` must be exactly four digits, the reason 3–200 characters, exactly one of the
  two; `CourierProfileIn` forbids unknown fields (the home address and base district cannot be sent), checks area ids
  exist, days 0–6, `HH:MM` clock times sent together and different.
- **Hygiene.** No new dependency. No check was weakened: tests that changed now describe new behaviour (couriers must
  switch "available" on; the courier's fee-verified email is the new `pickup_ready`; courier links open `/delivery/...`).

## Did not apply
Admin creation, passwords, refresh tokens and backup codes, TOTP, NID image handling, and the one-Gmail-per-account
rule: unchanged by this phase.

## Accepted risks
1. **The code is evidence, not a gate.** "Deliver without code" with a reason is always possible, so a dishonest
   courier can still mark an order delivered. What protects the buyer: the reason is on the timeline, money is released
   only on the buyer's confirmation or after the 72-hour dispute window, and the buyer can dispute. A courier can also
   ask for the code before handing over.
2. **Service areas change without re-approval** (decided in the design). A courier can widen their districts and see
   more requests, which show only items and districts. Every change is audited; the admin's applications view shows the current
   districts (it reads them live).
3. **The offline queue keeps a typed code or a no-code reason on the phone** (localStorage, per account) until it is
   sent; it is removed when sent, on sign-out, and on conflict. It holds no address, names or notes, and a code is
   useless once the order is delivered.
4. **Rotating the blind-index key changes every running order's code.** Rotate between deliveries, or tell buyers to
   reopen their order to read the new code.
5. **The new-request notice walks every approved courier per order.** Correct, but linear in couriers; fine at campus
   scale, to revisit with a query by served district if the courier count grows (docs/09).

## Verify
`cd backend && ruff check . && pytest -q`: output in the phase report.
