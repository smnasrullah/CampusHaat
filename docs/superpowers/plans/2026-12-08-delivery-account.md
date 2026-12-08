# Delivery account (Phase 23-2) Implementation Plan

> Executed inline in one session (superpowers:executing-plans). Steps are test-first, one commit per task or smaller.

**Goal:** a courier console that works one-handed on a weak network.
**Architecture:** delivery module of its own: `routers/delivery.py` (HTTP) + `services/courier.py` (rules) + `pages/delivery/*`.
**Spec:** `docs/superpowers/specs/2026-12-08-delivery-account-design.md`

## Global constraints
- No new dependency. Courier words in `src/i18n/courier.{bn,en}.json` (lazy, namespace `courier`); only nav labels,
  `errors.*`, `notice.*` go in the main files. First-load JS stays under 250 kB gz (baseline 247.8).
- Every new route: `CourierUser` (or stated), ownership check, rate limit, schema, audit without PII, IDOR test.
- Baseline: frontend 634 passed; backend recorded before the first change.

## Review focus
- A step queued offline whose answer was lost: replay must count as done, not as an error.
- Two accounts on one phone: one courier's queued taps must never be sent as the other.
- Working hours crossing midnight (22:00 to 02:00).
- Old couriers with no hours and `available=false`: see the "you are off" state, never an unexplained empty list.
- A courier who is deselected or the order cancelled: address and code answer 404/403 at once.

## Tasks

### 1. Delivery module and safety fixes (P1, P2, P3, P9)
- Move the `/delivery/*` and `/orders/{id}/courier/*` routes to `routers/delivery.py`; paths unchanged.
- `services/courier.py`: `served_areas(db, profile) -> set[UUID]`, `profile(db, courier) -> DeliveryProfile`.
- Offer outside served areas: `404 order_not_found`. Rate limits on offer, withdraw, steps, ack, availability.
- Unpaid selected courier (`awaiting_fee_payment`, `fee_verifying`): `buyer_note` and event notes are null.
  For any courier, event notes of other people are null.
- `GET /delivery/jobs/{order_id}/address -> {address}`: assigned courier, statuses assigned / picked up / out;
  `no-store`; audit `order.address_viewed`. Else `404 order_not_found` / `409 address_not_available`.
- Tests: `tests/test_delivery_account.py`. Docs: `06-SECURITY.md`; checkout and privacy copy for the buyer.

### 2. Onboarding and sign-in reasons (P5, P6)
- `GET /kyc/status` also returns `approval_reason`. Reopened courier (pending_kyc + last rejected) gets the upload form
  with the old reason shown.
- Closed account at sign-in: reason shown (only the answers that already come after correct proof), link to help.

### 3. Availability, hours, auto-off, profile (P4); migration `0019`
- `DeliveryProfile.work_days: list[int]` (0=Mon), `work_start`, `work_end` (`"HH:MM"` or null), `last_active_at`.
- `courier.on_duty(profile, now) -> bool` (Bangladesh UTC+6; end < start crosses midnight).
- Off duty: `/delivery/requests` is `[]`, offer is `400 courier_unavailable`.
- `PATCH /delivery/profile {vehicle?, service_area_ids?, work_days?, work_start?, work_end?}`; audit.
- Scheduler job `courier_auto_off` (setting `courier_idle_off_hours=4`), not with a running job; notice `courier_auto_off`.
- `/delivery/me` returns `on_duty`, hours, areas, `base_area_id`.

### 4. Requests and offers
- `CourierRequestOut` + `categories`, `my_offer {id, fee, eta_minutes, note, state}`, `fee_hint {low, high}|null`
  (completed fees for the same two areas, only from 5 up).
- `GET /delivery/offers -> [offer + order summary + state]`, state `sent|selected|not_picked|withdrawn|closed`.
- UI: `pages/delivery/Requests.tsx`, `Offers.tsx`, `OfferForm.tsx`.

### 5. Job page, handoff code, offline queue
- `courier.handoff_code(order_id) -> str` (HMAC with a server key, 4 digits). `OrderOut` never carries it;
  `GET /orders/{id}/handoff-code` for the buyer from `courier_assigned` to `out_for_delivery`.
- `POST /orders/{id}/courier/delivered {code?, no_code_reason?}`: exactly one is required; wrong code
  `400 wrong_handoff_code`; 5 wrong tries `429 handoff_code_locked`. The event note records which happened.
- `lib/courierQueue.ts`: `enqueue({userId, orderId, step, code?, reason?})`, `flush()`, localStorage per account,
  cleared on sign-out; "already done by me" = success; cancelled / reassigned = conflict, dropped.
- `pages/delivery/Job.tsx` replaces the shared order page at `/delivery/jobs/:id`. Update `03-WORKFLOWS.md`.

### 6. Earnings (P7)
- `GET /delivery/earnings -> {pending, held, paid, earned, rating, completed_count, jobs:[{order_id, order_no,
  completed_at, fee, platform_cut, net}], payouts:[...]}`; `GET /delivery/earnings.csv` (formula-safe).
- Dashboard `earned` and weekly series become net. UI with lazy chart; payout wallet reused from `WalletPage`.

### 7. Notifications (P8)
- New types: `courier_request` (on `awaiting_courier_selection` from `placed`, on-duty couriers serving the area),
  `rules_updated`, `order_disputed`, `courier_auto_off`.
- Courier targets: order -> `/delivery/jobs/{id}`, wallet -> `/delivery/earnings`, new `delivery_requests`,
  `delivery_rules`; `link_for` the same.

### 8. Navigation and polish
- `navConfig.delivery` groups as in the prompt; status bar and `/delivery/status`; `/delivery/help`; outdoor
  contrast switch (`data-contrast="high"` tokens in `index.css`, covered by `contrast.test.ts`); chat quick replies.

### 9. Security review (Opus 5.5) and `docs/SECURITY-AUDIT-DELIVERY.md`

### 10. Browser sweep
- `e2e/tests/zb-delivery-account.spec.ts`: full courier journey at 390 px, throttled and offline; screenshots;
  `BUGFIX-LOG.md`, `09-ROADMAP`, `make lint test build`.
