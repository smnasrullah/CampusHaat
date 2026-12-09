# Admin console (Phase 23-4): design

Approved in outline 2026-12-09. Source: `prompts/phase-23-4-admin-account.md`. Branch `feat/role-admin`, taken from
`feat/role-shop` (23-0 to 23-3 are not in `main` yet).

## Why
An admin runs the whole platform from one console: nothing important waits unnoticed, every sensitive action is audited,
and a stolen or unattended admin session can do little damage. Most queues and actions exist; this phase fills the gaps
and hardens them.

## Goals
- Sensitive actions need a fresh authenticator code; admin sessions end when unused.
- A test proves no non-admin can call any `/admin/*` route.
- Every queue shows how long its oldest item has waited, and each admin notification opens the exact record.
- Every task in the phase prompt has a working screen.

## Not goals
- Second-admin approval (decided: not yet; a two-person rule locks out a single admin).
- Automatic suspension from strikes (decided: strikes are recorded only).
- Admins reading order or contract chats beyond reported messages (decision 38 stands).
- Editing configuration from the browser. Settings are shown read-only.
- Provider payout API (none exists; payouts are sent by hand and recorded).

## Constraints
- Rules in `CLAUDE.md`: money as `Decimal`, services hold money logic, no applied migration is edited, no PII in logs,
  chat text only through `services/chat_keys.py`, bn + en, 360 px, light + dark, reduced motion, no demo data.
- No new dependency (`cmdk`, `recharts` already present).
- First-load JS is at 249.7 of 250 kB gz: every new admin string goes in a lazily loaded i18n file, every new screen in
  an admin chunk.

## Approaches considered
- **Extend the existing console (chosen).** Same routes, `AdminTable`, `navConfig` and services. `AdminPages.tsx`
  (667 lines) is split by area only where this phase already changes it.
- Rebuild the admin front end as new screens. Cleaner files, but throws away tested screens for no new behaviour.

## Design

### 1. Security
- **Code step-up** (`require_totp`) for: creating an admin (exists); any block, suspend, unblock, reopen, recovery
  approval or method reset **whose target is an admin**; recording a payout when that payee's payouts in the last 24 h,
  including this one, reach `ADMIN_PAYOUT_STEPUP_AMOUNT` (default ৳5,000); reversing a payout. Missing code answers
  `step_up_required`. The code is checked before the idempotency record is opened and is left out of its request hash.
- **Idle sign-out:** the browser signs an admin out after 15 minutes without keyboard, pointer or touch input, with a
  warning one minute before. Background refreshes do not count. Tabs share the activity time.
- **Session limit:** an admin session stops working `ADMIN_SESSION_HOURS` (default 12) after sign-in, enforced on the
  server for requests, refresh and WebSocket.
- **IP allow-list:** `ADMIN_IP_ALLOWLIST` (CIDRs, empty = off), applied to admin sign-in and every admin route.
- **Rate limits** per admin account on `/admin/*`, tighter on exports and PII reads.
- **Audit log:** filters stay, add CSV export (formula-safe, itself audited). Remove the doubled route decorator.
- **HSTS** in `frontend/nginx.conf` (the API already sends it).
- **403 matrix test:** walks `app.routes`, calls every `/api/v1/admin/*` route as user, delivery, shop (403) and with
  no token (401), so a new route is covered automatically.
- **Sessions page** in the console: the admin's own sessions with revoke (API exists).

### 2. Money
- Payment queue: order number and link, payer, gateway status, age. Reused TrxIDs are already refused at submission, so
  there is nothing to flag in the queue; a rejected-earlier TrxID on the same order is shown.
- **Payout reversal** ("mark failed"): a recorded payout whose money did not arrive is set to `failed` with a reason and
  code; a balancing ledger transaction returns the amount to the payee's payable; the TrxID stays used; payee and admins
  are notified. Once only, locked like a payout. Reconciliation must stay clean afterwards.
- Reconciliation screen: the identity (payments − payouts − refunds = escrow) with differences highlighted and each
  issue linked to its record. CSV exists.
- Order detail for admins: full event timeline, payments, refunds, dispute actions. "Complete" now requires a reason.

### 3. KYC and role approvals
- Queue filters by account type and age; rotate beside zoom; typed account data beside NID data.
- Warnings: same NID number on another account type, or on an earlier rejected submission (same-type duplicates are
  already impossible).
- Every view carries a reason in the audit entry: reviewing a pending item records "verification" automatically;
  opening a decided one asks the admin to type it. *(my call: a typed reason per queue item would stop `j/k` working)*
- `a` still asks to confirm; "Approve next KYC" in the palette opens it, it never approves blind.

### 4. Support inbox
- Existing: open / in progress / resolved, assign to me, quick replies, no text in the list, audited opening.
- Add: assign to a named admin, internal notes (encrypted with the conversation's key through `chat_keys`, never sent to
  the account), age badges, filter by category and status, search by account name (never message text), bulk resolve,
  photo replies.

### 5. Moderation and users
- Reports: link to the target, bulk resolve / dismiss, "take down listing" from the report.
- Listing screen: search, take down with reason (seller sees it), restore.
- Users: search, filters, block / suspend / unblock / reopen, each with a reason.
- **Strikes:** added when a report is upheld or a listing taken down; expire after 90 days; shown on the user; an admin
  can withdraw one. No automatic effect.
- **Appeals:** a blocked, suspended or closed account that passes password **and** code gets no session but a
  single-use 15-minute appeal token, good for one message. It arrives in the support inbox under category `appeal`.
  One open appeal per account. Admin accounts excluded.

### 6. Platform
- Institutions: add, edit, deactivate. Categories: add, rename, reorder, delete only when unused. Slugs never change;
  the seed must not overwrite admin edits.
- Delivery rules: version history; publishing already forces couriers to acknowledge again.
- Announcements: bn + en text, audience by account type, start and end, off switch; shown as a dismissible banner.
- Settings page: allowlisted non-secret values only.

### 7. Console
- Navigation as in the prompt. Existing screens it does not list (refunds, recovery, email claims, contract disputes)
  go under Money, Verification and Operations.
- Overview: add oldest-wait per queue and a "needs attention" list sorted by it, with age badges (`lib/sla.ts`).
- Admin notifications: KYC submitted, payment to verify, dispute opened, report filed, support message, payout
  reversed, admin created. Each is a registered target pointing at the record (`?item=` in the queue).
- Tables: column chooser and export of what is shown; palette actions including "find payment by TrxID"; shortcut help.

## Delivery order
Security, money, review and support, moderation and platform, console, then bug sweep (log in `BUGFIX-LOG.md`),
`docs/SECURITY-AUDIT-ADMIN.md`, screenshots (390 / 768 / 1280, bn + en, light + dark) and `make lint test build`.
Each part is tests first with small commits and leaves the app working.

## Left to the builder
Table and column names, endpoint paths, component split, exact rate-limit numbers.
