# Phase 23-4 — ADMIN account: operations console, support inbox, security, professional polish
**Model:** Opus 5.5 or Fable 5.2 for security/audit/money parts (plan mode); Sonnet 5.5 for UI
**Prerequisite:** 23-0 merged. Branch `feat/role-admin`.
**Skills:** `frontend-design`, `webapp-testing`, `superpowers` (systematic-debugging, code-review, verification-before-completion)

## Role
Principal engineer + operations-tool designer owning the **Admin** experience. Admins verify NIDs (delivery, shop), approve roles, verify payments, pay couriers, resolve disputes and reports, answer support messages, block accounts, and create other admins. Admin accounts are created only by an admin (TOTP re-auth) or `make admin`.

## Goal
A fast, dense, trustworthy cockpit where nothing important waits unnoticed and every sensitive action is audited and reversible where possible.

## Navigation (configure `navConfig.admin`)
- **Top bar primary:** Overview · KYC · Payments · Orders · Inbox.
- **Drawer groups:** *Verification* (KYC queue, Role approvals) · *Money* (Payments to verify, Courier payouts, Reconciliation) · *Operations* (Orders, Disputes, Deliveries, Delivery rules) · *Moderation* (Reports, Listings takedown, Users: block/unblock/reopen) · *Support* (**Inbox**: messages sent via "Report to admin") · *Platform* (Institutions, Categories, Announcements, Settings) · *Security* (Audit log, Sessions, Create admin) · *Help & Legal*.

## Tasks
1. **Overview:** KPI row (signups, KYC queue age, orders by status, GMV, delivery fees collected vs paid out, open disputes/reports, support backlog), charts (recharts, lazy), "needs attention" list with ages/SLA badges. Real data only.
2. **KYC review split-view:** queue with filters (type, age), zoomable/rotatable NID images beside the form, side-by-side submitted-vs-typed data, keyboard `j/k` next/prev, `a` approve, `r` reject (reason required), duplicate-NID warning, every decrypt/view audited with reason; admin sees decrypted NID only inside this view.
3. **Payments & payouts:** payment verification queue (method, TrxID, amount, order link, duplicates flagged), payout queue with batch export CSV, mark paid with TrxID, **reconciliation view** (verified payments − payouts − refunds = platform balance; discrepancies highlighted). Large payouts and new-admin creation need **re-auth (TOTP)** and optionally a **second admin's approval** (design in plan; ask me).
4. **Support Inbox** (messages from "Report to admin"): statuses (open/in progress/resolved), assign to admin, canned replies, internal notes, attachments, SLA/age, search/filter by category, bulk resolve; replies reach the user as notifications that deep-link to the thread. **Admins cannot browse private user chats**; they may read only support threads addressed to admins and **reported messages**, decrypted on demand with a mandatory reason and audit entry.
5. **Orders & disputes:** order timeline with all events, chat context for reported disputes only, resolve (complete/refund/partial) with reason, audit.
6. **Moderation & users:** reports queue with bulk actions, listing takedown with reason (visible to the seller), user search, block/suspend/unblock/reopen with reason, strike system (propose; ask before enabling), appeal flow.
7. **Platform settings:** institutions/categories CRUD (slug-stable), delivery-rules editor with versioning (couriers must re-acknowledge), announcements/banners, config flags (`VERIFICATION_METHODS`, `FEEDBACK_FORM_URL`, `kyc_grace_days`…) shown read-only unless safe to edit.
8. **Notifications (deep-linked, with age):** new KYC submission, payment to verify, dispute opened, report filed, support message, payout failed, admin created — each opens the exact record.
9. **Hardening:** idle timeout (e.g., 15 min) with re-login, TOTP re-auth for sensitive actions, session/device list with revoke, IP allow-list option, rate limits, immutable audit log (append-only, no update/delete API) with filters + export, CSP/HSTS, no PII in logs, secrets never in the bundle. Fresh hostile review: role escalation, IDOR, mass assignment, privilege checks on **every** `/admin/*` route (test that a user/delivery/shop token gets 403 on all of them), `docs/SECURITY-AUDIT-ADMIN.md`.
10. **Professional polish:** dense but readable tables (sticky header, sort, filter, saved views, pagination, column chooser, export), command palette (`Ctrl/⌘ K`) with actions ("Approve next KYC", "Open payment TRX…"), keyboard shortcuts help, confirmations + undo where reversible, remove every demo/placeholder string, bn+en.
11. **Bug sweep** of every admin flow in a real browser, fix + regression tests, log in `docs/BUGFIX-LOG.md`.

## Done when
An admin can run the whole platform from this console — approve NIDs/roles, verify payments, pay couriers, resolve disputes/reports, answer support — with all sensitive actions audited, a passing 403 matrix for every admin route, security report committed, zero console errors, evidence pasted.

## Rules for every Phase 23 prompt
You make CampusHaat feel like a **real production product, not a demo**: no placeholder/"lorem"/"demo"/"test" text, no fake data, no dead links/buttons, no console errors. Every screen has loading, empty, error and offline states. Strings in both `bn.json` and `en.json`; dark + light; 360 → 1920 px; WCAG AA; reduced-motion honoured; Lighthouse mobile ≥ 90 and main JS < 250 kB gz must not regress. Every new endpoint: explicit auth dependency, ownership/IDOR check, rate limit, schema validation, audit/log without PII, tests. No new dependency without asking (`cmdk`, `recharts`, `@floating-ui/react`, `framer-motion` approved). Read the current code before changing anything; do not assume file names. Plan mode first: show the plan, wait for my OK, tests first, small commits, evidence at the end (`make lint test build`, Playwright screenshots at 390/768/1280 px, bn+en, light+dark).
