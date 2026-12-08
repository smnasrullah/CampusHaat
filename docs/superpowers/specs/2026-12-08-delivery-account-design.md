# Phase 23-2: delivery account — design and plan

Status: **approved 2026-12-08** (handoff code: yes; availability takes effect: yes). Source: `prompts/phase-23-2-delivery-account.md`. Branch: `feat/role-delivery`, cut from
`feat/role-user` (23-0 and 23-1 are not in `main` yet).

## Intent

A courier works one-handed, outdoors, on a weak network, and always knows: what is available, what to do now, what they
will earn and what the admin needs from them.

**Unchanged:** NID + admin approval; rules acknowledged before bidding; courier sets fee and ETA; buyer picks; buyer pays
the fee to the admin; admin pays the courier; courier area data is admin-only; order state transitions.

**Not in this phase:** maps or GPS, voice calls, showing phone numbers, offline copies of order data, per-order payouts,
changes to the shop / user / admin consoles beyond what a courier feature needs.

## Problems in today's code (fixed by this plan)

| # | Problem | Where |
|---|---------|-------|
| P1 | The delivery address is stored encrypted and never read back: the courier does not get it | `models/order.py`, `routers/orders.py` |
| P2 | A courier can send an offer on any open order whose id they have, also outside their service areas | `make_offer`, `create_offer` |
| P3 | A selected but unpaid courier already gets the full order: buyer note and timeline notes | `OrderOut`, `GET /orders/{id}` |
| P4 | The availability switch has no effect | `open_requests`, `make_offer` |
| P5 | An admin reopens a courier after a rejected NID, but the web app shows no upload form again | `OnboardingPage` |
| P6 | A closed account is told only "This account is closed": no reason, no way to appeal. A rejected approval shows no reason either | `errors.account_closed`, `OnboardingPage` |
| P7 | "Earned" is before commission, pending and paid are after it | `dashboards.courier_summary` |
| P8 | Order and wallet notifications send a courier to the `/app/...` pages | `notification_targets`, `link_for` |
| P9 | Courier write routes have no rate limit | `routers/orders.py` |

## Approaches

| Way | Trade-off |
|-----|-----------|
| Extend the shared order and wallet pages with courier branches | Least code; the shared pages grow harder to change and cannot be tuned for one-handed use |
| **A delivery module of its own** (picked): `pages/delivery/*`, `routers/delivery.py`, `services/courier.py`, courier-safe schemas | More files; one place to review for privacy |
| A separate courier app | Duplicates sign-in, chat and notifications |

Offline: **a small queue saved on the device** (picked). A service-worker background sync is ruled out: it is missing on
iOS and cannot use our memory-only access token.

## Design

### Delivery address (decided: option A)
`GET /delivery/jobs/{id}/address`: assigned courier only, only in `courier_assigned`, `picked_up_by_courier`,
`out_for_delivery`; rate limited, `no-store`, each read audited without the address. Never part of `OrderOut`, never saved
on the device. Checkout and the privacy page tell the buyer that the chosen courier sees it. There is no stored pickup
address: the courier asks the seller in the order chat. No phone numbers; "contact" means the in-app chat.

### Handoff code (approved)
- The buyer sees a 4-digit code on the order from assignment on. The courier types it to mark delivered.
- Nothing new is stored: the code is derived from the order id with a server key. Five wrong tries lock code entry for
  that order.
- No code available: "Deliver without code" with a reason, written on the timeline for the buyer and admin.
- It does **not** release money: buyer confirmation or the 72 h window still does.

| For | Against |
|-----|---------|
| Evidence that courier and buyer met; helps the admin in a dispute | Says nothing about the item's condition |
| Stops a courier marking "delivered" unnoticed | A courier can ask for the code before handing over |
| | Offline, the code is checked only on sync; a wrong one comes back as a conflict |
| | One more step at the door; the fallback keeps it from blocking, and so from being proof |

### Availability
- Off means: no requests, no new offers, no new-request notices. Running jobs are unaffected.
  **Effect on existing couriers:** the default is off, so they must switch on to see requests.
- Optional working hours (days + one time range, Bangladesh time). Outside them counts as off.
- Auto-off after 4 h (setting) without a deliberate action and with no running job. Background polling does not count.

### Requests and offers
- Cards: pickup → drop district, items, count and category. Listings have no size field and none is added.
- Fee hint: the range of real completed fees for the same two areas, shown only from 5 deliveries up.
- Offer states: sent, selected, not picked, withdrawn, closed. "My offers" page. An offer cannot change after selection.
- Live: 15 s polling plus the notification event.

### Active job
Own page: stepper, one large button per step with confirmation, address, order chat with quick replies ("On my way",
"Arrived", "Can't find address"), what this job earns.

### Offline queue
- Saved per account: order id, step, tap time (and the typed code). No address, names or notes. Cleared on sign-out.
- Sent in order when back online. If the server says the step is already done by me, it counts as sent. If the order was
  cancelled or moved elsewhere, the courier gets a plain message and the item is dropped.
- The server's time is recorded, not the tap time (this favours the buyer's dispute window).
- Limit: after a reload without signal the job screen has no order data; queued taps survive and go once signed in.

### Earnings
Pending, held (delivered, not yet released) and paid; per delivery: fee, platform cut, yours. Payouts are batches, so
TrxID and date are listed per payout, not per order. Lazy chart, CSV export (formula-safe), rating, completed count,
payout wallet.

### Onboarding and status
Registered → Verified → NID sent → NID approved → Account approved → Rules accepted, with the one next action and the
admin's reason when rejected. Closed account: the reason (only after correct sign-in proof) and how to appeal.
**My call:** the full tracker is on onboarding and `/delivery/status`; the console shows a sticky one-line bar only while
something blocks bidding, to save space at 360 px.

### Notifications
New: request in my area (in-app and push, one per order, available couriers only), rules updated, dispute opened,
auto-off. Existing ones lead to `/delivery/...` pages.

### Profile
Edit vehicle and service areas; audited; no new admin approval needed (**my call**). Home address and base area are not
editable here.

### Navigation and polish
Top: Requests, My jobs, Earnings, Rules. Phone bar: Home, Requests, My jobs, Earnings. Drawer groups as in the prompt,
each its own address. Targets ≥ 48 px, high-contrast outdoor switch (saved on the device), skeletons, empty and error and
offline states, courier help page, `bn` + `en`.

## Plan

Each step: failing tests first, then code, small commits.

| Step | Work |
|------|------|
| 0 | Branch; record the baseline (`make lint test build`, bundle size, Lighthouse) |
| 1 | Safety fixes: P2, P3, P9; delivery router and service split; IDOR tests; address endpoint (P1) |
| 2 | Onboarding and sign-in: P5, P6, status tracker |
| 3 | Availability, hours, auto-off, profile edit (migration `0019`) (P4) |
| 4 | Requests, offer form, My offers |
| 5 | Job page, offline queue, handoff code if approved (`03-WORKFLOWS.md`) |
| 6 | Earnings and CSV (P7) |
| 7 | Notifications and targets (P8) |
| 8 | Navigation, outdoor mode, quick replies, help, copy |
| 9 | Privacy and handoff review (**switch to Opus 5.5 here**), `SECURITY-AUDIT-DELIVERY.md` |
| 10 | Real-browser bug sweep with throttled and offline network, `BUGFIX-LOG.md`, screenshots (390 / 768 / 1280, `bn` / `en`, light / dark), docs, final `make lint test build` |

No new dependencies. Done when: register → NID → approval → rules → offer → selected → delivered → earnings works on a
throttled phone viewport, the offline queue is proven by a test, notifications open the right page, no console errors.

**Known risk:** Lighthouse mobile performance is already 70–76, under the 90 target, so this phase promises no regression,
not 90. First-load JavaScript was 243.6 kB of 250 kB after 23-0: new pages are lazy-loaded.
