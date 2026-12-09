# Phase 23-3 — SHOP account: catalogue, order queue, pickup, analytics, professional polish
**Model:** Sonnet 5.5 (Opus 5.5 for the stock/concurrency review step)
**Prerequisite:** 23-0 merged. Branch `feat/role-shop`.
**Skills:** `frontend-design`, `webapp-testing`, `superpowers` (systematic-debugging, code-review, verification-before-completion)

## Role
Engineer + UX designer owning the **Shop** experience: a seller who lists stock in volume, prepares **pickup orders** and messages "ready". Shops need NID + admin approval per current decision (trade licence optional); confirm in your plan if I changed that.

## Goal
Shop owners run their store from one professional console: stock, orders, pickups, customers, sales.

## Navigation (configure `navConfig.shop`)
- **Top bar primary:** Orders · Listings · Inventory · Messages.
- **Drawer groups:** *Orders* (Incoming, Preparing, Ready for pickup, Delivery orders, History/returns) · *Catalogue* (**My listings**, Add item, Bulk edit/import, Categories) · *Inventory* (Stock levels, Low-stock alerts) · *Insights* (Sales, Top items, Customers) · *Shop profile* (Name, address, hours, trade licence, approval status) · *Messages & Notifications* · *Account & Security* · *Help & Legal* (Report to admin, Google Form).

## Tasks
1. **Order queue** as a board/list: New → Accepted → Preparing → **Ready for pickup** → Completed, plus delivery orders waiting for courier. One-click actions with confirmation; **"Ready" button sends the system message + notification to the buyer** and starts a handover code (design in plan); SLA timers (accept within X minutes — configurable) with visual warnings; reject with reason; stock reserved/restocked per existing order rules.
2. **My listings** (same API as user, shop-grade): stock editing inline, status (active/paused/sold out/pending review/removed by admin + reason), views, orders, bulk actions, **CSV import/export** (validate rows, preview, error report; ask before adding a CSV library), low-stock threshold + alerts, duplicate, categories.
3. **Inventory:** per-item stock history (who changed what, when), oversell protection under concurrency (row locks/atomic updates; test with parallel orders on PostgreSQL), negative stock impossible.
4. **Insights:** sales by day/week, top items, orders by status, average preparation time, repeat customers, revenue (recharts, lazy) — real data only, designed empty states, CSV export.
5. **Shop profile:** name, address, district, opening hours, trade licence, approval status tracker (Verified → NID → Approved), public shop page (guest-safe: name, district, rating, items; no PII).
6. **Notifications (deep-linked):** new order, order cancelled, buyer message, courier assigned, pickup completed, review received, low stock, approval result.
7. **Messaging:** per-order buyer chat, quick replies ("Ready for pickup", "Out of stock, can I offer alternative?"), message status ticks, offline queue.
8. **Security pass:** only the owner/staff of a shop can see/modify its orders and listings, IDOR tests, price/stock tampering, mass assignment on listing updates, CSV injection (`=`/`+`/`@` cells) in imports/exports, upload checks; `docs/SECURITY-AUDIT-SHOP.md`.
9. **Professional polish:** keyboard-friendly tables, saved filters, confirmation + undo, print-friendly pick list/packing slip, Help/FAQ for shops, remove every demo/placeholder string, bn+en natural copy.
10. **Bug sweep** of every shop flow in a real browser, fix + regression tests, log in `docs/BUGFIX-LOG.md`.

## Done when
A shop can register → NID → approval → list stock (including CSV) → receive a pickup order → accept → prepare → press Ready → buyer notified → handover, see all its listings and insights, with concurrency tests green, zero console errors, evidence pasted.

## Rules for every Phase 23 prompt
You make CampusHaat feel like a **real production product, not a demo**: no placeholder/"lorem"/"demo"/"test" text, no fake data, no dead links/buttons, no console errors. Every screen has loading, empty, error and offline states. Strings in both `bn.json` and `en.json`; dark + light; 360 → 1920 px; WCAG AA; reduced-motion honoured; Lighthouse mobile ≥ 90 and main JS < 250 kB gz must not regress. Every new endpoint: explicit auth dependency, ownership/IDOR check, rate limit, schema validation, audit/log without PII, tests. No new dependency without asking (`cmdk`, `recharts`, `@floating-ui/react`, `framer-motion` approved). Read the current code before changing anything; do not assume file names. Plan mode first: show the plan, wait for my OK, tests first, small commits, evidence at the end (`make lint test build`, Playwright screenshots at 390/768/1280 px, bn+en, light+dark).
