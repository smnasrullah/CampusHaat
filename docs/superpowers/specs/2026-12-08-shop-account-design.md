# Phase 23-3: shop account (design and plan)

Status: **approved 2026-12-08**. Source: `prompts/phase-23-3-shop-account.md`.


## Context
A shop sells in volume and works from a counter. Today its console is one order board, the student's listings page and
the sell form. This phase gives it a full console: order queue with pickup code, listings with CSV, stock history,
insights, shop profile and public shop page.

**Branch:** `feat/role-shop`, cut from `feat/role-delivery` (23-0, 23-1, 23-2 are not in `main` yet, so "23-0 merged"
is not literally true). The untracked `prompts/` files stay untracked.

**Unchanged (please confirm):** shops need NID + admin approval, trade licence optional; money rules; order statuses.

## Decided with you
- "Accepted" and "Preparing" are one board column (`seller_accepted`). No state-machine change.
- Shop pickup handover needs the buyer's 4-digit code, or a written reason.
- A rejected / suspended shop: items hidden and not orderable, no new accepts, accepted orders can be finished.

## Problems found in today's code (fixed here, each with a failing test first)
| # | Problem | Where |
|---|---------|-------|
| S1 | Rejected / suspended shop stays on sale and can accept orders | `search`, `public_view`, `place_order`, `/accept` |
| S2 | Setting stock writes an absolute number: a sale made while the form was open is overwritten (units reappear) | `listings.update_listing` |
| S3 | Bulk actions lock listings in request order, orders lock in id order: possible deadlock | `listings.bulk` |
| S4 | The board reads the newest 100 orders, so an old open order disappears | `GET /orders?as=seller` |
| S5 | Board "Reject" sends no reason and asks for no confirmation | `ShopPages.tsx` |
| S6 | Shop order and review notifications open `/app/...`, not the shop console | `notification_targets` |
| S7 | Shop sales days are cut at UTC midnight, not Bangladesh time | `dashboards.shop_summary` |

## Where my plan differs from the spec
- **No "pending review" listing status:** no moderation queue exists. Statuses: active, paused, sold out, deleted,
  removed by admin (+ reason).
- **No shop staff:** only the owner account exists. Staff accounts go to the roadmap.
- **Categories** are platform reference data: the page counts and filters the shop's items per category.
- **Bulk edit** of price / stock = export CSV, edit, import. The existing bulk pause / resume / sold / delete stay.
- **No new dependency:** CSV is parsed and written server-side with Python's `csv`; `recharts` is already installed.
- **SLA timer** is a warning only; nothing is auto-rejected or cancelled.
- **Undo** covers listing actions. Order steps cannot be reversed, so they get confirmation instead.
- **Shop name, address, district, trade licence are locked after approval** (the admin checked them; changes go through
  "Report to admin"). Description, opening hours and accept-time are editable.

## Approach
A shop module of its own, as for delivery in 23-2: `routers/shop.py`, `services/shop/` (queue, stock, csv, insights,
profile), `pages/shop/*`, `i18n/shop.{en,bn}.json` loaded with the shop chunk (pattern: `i18n/courier.ts`). All new
routes use the existing `ShopUser` dependency, a rate limit and a Pydantic schema, and are scoped to the caller.

## Design

### Order queue (`/shop/orders`)
- Columns: New → Preparing → Ready for pickup → Delivery (waiting for courier / on the way); History tab (completed,
  cancelled, rejected, refunded). Stacked on phones. `GET /shop/queue` returns every open order (S4).
- Accept, Ready, Handover confirm; Reject needs a reason. "Ready" already sends the system chat message and the
  notification (`order_service.apply_transition`): reused.
- Accept-within time per shop (default 60 min, 5–1440): amber at 75 %, red when over, with text, not colour only.
- Print: pick list (all Preparing, grouped by item) and packing slip per order, via print CSS. No buyer contact data.

### Handover code
- Reuses `courier.handoff_code(order_id)` (derived, nothing stored) and its 5-try lock.
- Buyer sees the code on a shop pickup order in `ready_for_pickup` (`GET /orders/{id}/handoff-code`).
- Shop's `POST /orders/{id}/handover` takes `{code}` or `{no_code_reason}`; the kind goes on the timeline.
  Buyer's own "received" and student sellers are unchanged. Evidence, not a money gate (pickup holds no money).

### Stock (migration 0020)
- New `stock_movements`: listing, change, quantity after, reason (created, order, restock, edit, import, sold), actor,
  order, time. One helper writes quantity and the row together; used by place, restock, edit, mark sold, create,
  duplicate, import. History starts at the migration: nothing is back-filled.
- Edits send `expected_quantity`; a mismatch answers 409 `stock_changed` (S2). Bulk sorts ids (S3). The DB check
  `quantity >= 0` already forbids negative stock.
- `listings.low_stock_at` (default 3). A sale that crosses it notifies the shop once per crossing.
- PostgreSQL tests: parallel orders for the last units, order vs edit, order vs import, cancel vs bulk.

### Listings and CSV
- `/shop/listings` extends `MyListingsPage`: inline stock, threshold, history link, saved filters (`SavedViews`),
  keyboard-friendly table, undo on pause / delete.
- Export: own listings. Import: upload → preview with per-row errors and an error report → confirm. All valid rows or
  none. Rows with an `id` update own items; rows without create **paused** items (they have no photos yet), pickup
  district defaulting to the shop's. Limits: 500 rows, 1 MB, UTF-8, 5 imports per hour (replaces the 30-per-hour
  new-listing limit for imports).
- Cells starting `= + - @`, tab or CR are neutralised in every shop export.

### Insights (`/shop/insights`)
Sales and revenue by day / week, top items, orders by status, average preparation time (accept → Ready, pickup orders),
repeat customers (first name and order count only), CSV export. Revenue = item value of completed orders. Charts lazy,
empty states, Bangladesh days (S7).

### Profile and public shop page
- `/shop/profile` (hours, description, accept-time) and `/shop/status` (Verified → NID → Approved, admin's reason).
- Public `/store/:slug` (`/shop` is the private console): name, district, description, hours, rating, items on sale.
  Contact details scrubbed (`public_view.scrub`); no address, licence or owner name; 404 unless approved.

### Navigation, notifications, chat, help
- `navConfig.shop` as in your spec; top bar and phone bar: Orders · Listings · Inventory · Messages.
- `SHOP_ROUTES` in `notification_targets` (S6); new `low_stock`; existing types for new order, cancellation, message,
  courier assigned, completion, review and approval get a test that each opens the right shop page.
- Quick replies "Ready for pickup" and "Out of stock, can I offer an alternative?" (pattern: `useCourierReplies`).
  Ticks and offline queue already exist from 23-0; verified, not rebuilt.
- `/shop/help` FAQ; Report to admin and the Google Form already sit in the drawer's legal items.

## Order of work (tests first, a commit or two each)
1. Branch; this design to `docs/superpowers/specs/`.
2. Stock: migration 0020, movements, S2, S3, concurrency tests. **Then the Opus 5.5 review step** (you switch with
   `/model`, or tell me to use an Opus subagent).
3. S1, queue endpoint, handover code, SLA setting.
4. Queue UI, print, navigation, notifications, quick replies.
5. Listings + inventory pages, CSV.
6. Insights.
7. Profile, status, public shop page, help.
8. Security pass → `docs/SECURITY-AUDIT-SHOP.md` (IDOR on every `{id}` route with a second shop and a student account,
   price / stock tampering, mass assignment, CSV injection, uploads).
9. Browser journey and bug sweep → `docs/BUGFIX-LOG.md`; docs 03, 04, 05, 06, 09.

## Verification
- `make lint test build`; `make test-pg` for concurrency; migration up / down on PostgreSQL.
- `make e2e`: new `zc-shop-account.spec.ts` (register → NID → approval → CSV import → publish → pickup order → accept →
  Ready → buyer notified → code → handover → insights), updated `d-pickup-order.spec.ts`, under the console / network
  guard. `make e2e-visual` baselines updated.
- Screenshots 390 / 768 / 1280, bn + en, light + dark in `docs/phase-23-3-screenshots/`; 360 and 1920 checked.
- Lighthouse (`n-lighthouse`) and main-JS size compared with the commit before the phase.
