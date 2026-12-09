# Phase 23-2 — DELIVERY MAN account: work console, navigation, money, professional polish
**Model:** Sonnet 5.5 (Opus 5.5 for the privacy/handoff security review step)
**Prerequisite:** 23-0 merged. Branch `feat/role-delivery`.
**Skills:** `frontend-design`, `webapp-testing`, `superpowers` (systematic-debugging, code-review, verification-before-completion)

## Role
Engineer + UX designer owning the **Delivery** experience: used one-handed, outdoors, on weak mobile networks. Delivery rules are **unchanged**: NID verification + admin approval, admin-published rules must be acknowledged before bidding, courier sets own fee + ETA, buyer picks an offer, buyer pays the fee to admin (bKash/Nagad TrxID), admin pays the courier after delivery, courier area data is visible to admin only.

## Goal
A clear, fast, trustworthy console where a courier always knows: *what is available, what I must do now, how much I will earn, and what the admin needs from me.*

## Navigation (configure `navConfig.delivery`)
- **Top bar primary:** Requests · My jobs · Earnings · Rules.
- **Drawer groups:** *Work* (Requests in my areas, My offers, Active deliveries, History) · *Money* (Earnings, Pending payouts, Paid payouts) · *Profile* (Service areas & vehicle, Availability) · *Verification* (NID status tracker, Rules & acknowledgement) · *Messages & Notifications* · *Account & Security* · *Help & Legal* (Report to admin, Google Form).

## Tasks
1. **Onboarding states, always visible:** sticky status tracker — Registered → Verified (Authenticator) → NID submitted → NID approved → Role approved → Rules accepted; shows exactly what is blocking bidding, with the one next action. Closed/rejected NID shows the admin's reason and a resubmit path (per existing rules).
2. **Requests screen:** order cards limited to my service areas (pickup → drop district, item summary, size hint), fast **offer form** (fee ৳, ETA minutes, note) with validation and an estimate hint; "offer sent / selected / lost" states; live updates; rules-not-acknowledged blocks with a clear CTA.
3. **Active delivery stepper** (assigned → picked up → out for delivery → delivered) with large buttons and confirmation; **optional proof-of-handoff** (a 4-digit delivery code the buyer shows; ask me before adding — design it in the plan with the security trade-offs); call/chat buttons routed through in-app messenger (no raw phone numbers shown unless the order flow requires it).
4. **Offline-tolerant:** status actions queue with a visible "will sync" state when offline; never lose a tap; clear conflict messages if the order changed meanwhile.
5. **Earnings:** pending vs paid, per-order breakdown (fee, platform deduction if any), payout TrxID/date, charts (recharts, lazy), export CSV; rating and completed count.
6. **Availability toggle** (pulse indicator) and optional working-hours schedule; auto-off after idle period.
7. **Notifications (deep-linked):** new request in my area, my offer selected, fee verified → go pick up, rules updated (must re-acknowledge), payout paid, NID approved/rejected, dispute opened, buyer message.
8. **Messaging:** order chat with buyer/seller after assignment (message status ticks, offline queue from 23-0), quick-reply chips ("On my way", "Arrived", "Can't find address").
9. **Privacy/security pass:** a courier never sees another courier's area/profile data, buyer details only as the order requires, only the assigned courier can change status, offers can't be edited after selection, IDOR tests; `docs/SECURITY-AUDIT-DELIVERY.md`.
10. **Professional polish:** big touch targets (≥ 48 px), high-contrast outdoor mode, skeletons, designed empty states, remove every demo/placeholder text, Help/FAQ for couriers (rules, payout timing, disputes), bn+en copy reviewed for natural tone.
11. **Bug sweep** of every courier flow in a real browser (including throttled/offline network via Playwright), fix + regression tests, log in `docs/BUGFIX-LOG.md`.

## Done when
A courier can register → NID → approval → accept rules → offer → be selected → deliver → see earnings, on a throttled mobile viewport, with offline queue proven by test, notifications deep-linking correctly, no console errors, evidence pasted.

## Rules for every Phase 23 prompt
You make CampusHaat feel like a **real production product, not a demo**: no placeholder/"lorem"/"demo"/"test" text, no fake data, no dead links/buttons, no console errors. Every screen has loading, empty, error and offline states. Strings in both `bn.json` and `en.json`; dark + light; 360 → 1920 px; WCAG AA; reduced-motion honoured; Lighthouse mobile ≥ 90 and main JS < 250 kB gz must not regress. Every new endpoint: explicit auth dependency, ownership/IDOR check, rate limit, schema validation, audit/log without PII, tests. No new dependency without asking (`cmdk`, `recharts`, `@floating-ui/react`, `framer-motion` approved). Read the current code before changing anything; do not assume file names. Plan mode first: show the plan, wait for my OK, tests first, small commits, evidence at the end (`make lint test build`, Playwright screenshots at 390/768/1280 px, bn+en, light+dark).
