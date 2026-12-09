# Phase 23-1 — USER account (student / teacher): features, navigation, dashboard, professional polish
**Model:** Sonnet 5.5 (switch to Opus 5.5 only for the security review step)
**Prerequisite:** 23-0 merged. Branch `feat/role-user`.
**Skills:** `frontend-design`, `webapp-testing`, `superpowers` (systematic-debugging, code-review, verification-before-completion)

## Role
Product-minded engineer owning the **User** experience end to end. A user is a buyer, seller, job poster and job taker with **one account type `user`, no NID required** (rules for users do not change).

## Goal
The user can do everything from one clear, professional interface: buy, sell, manage what they posted, run jobs, message, and get notified — nothing hidden, nothing demo-like.

## Navigation (configure `navConfig.user`)
- **Top bar primary:** Browse · Jobs · Sell · My orders.
- **Drawer groups:** *Buy* (Browse, Cart, Wishlist, My orders & tracking, Reviews I wrote) · *Sell* (**My listings**, Sell an item, Sales orders, Earnings) · *Jobs* (Job board, Post a job, My posts, Proposals I sent, Contracts) · *Messages & Notifications* · *Account* (Profile, Security & 2FA, Sessions, Privacy, Settings) · *Help & Legal* (Help center, Terms, Privacy, Report to admin, Google Form).

## Tasks
1. **My listings** (`/app/listings`, backend `GET /listings/mine`): everything I posted for sale — photo, title, price, stock, status (active · paused · sold out · pending review · removed by admin + the admin's reason), created/updated, **views** (privacy-safe: at most once per visitor per day, no PII), orders count, wishlist count. Actions: Edit, Pause/Resume, Mark sold, Duplicate, Delete (soft; blocked with explanation while open orders exist), copy share link, open public page, bulk select. Filters, search, sort, grid/table toggle, summary cards (active items, stock value, orders in progress, needs attention), designed empty state. A seller cannot reactivate an admin-removed listing; stock can't go negative; counters can't be inflated.
2. **My orders:** Buying / Selling tabs, status chips, tracking timeline (courier offers with fee/ETA/rating, fee-payment screen with copy buttons and clear steps, confirm receipt, dispute within 72 h), reviews.
3. **Jobs area:** my posts with proposal counts, proposals inbox (shortlist/accept/decline), contract workspace entry points, proposals I sent with status.
4. **Dashboard:** next-best-action cards, active orders with progress, items selling, jobs, unread messages, earnings/spend charts (recharts, lazy) — real data only, designed empty states.
5. **Notifications for user types** (registered in the target registry): order status changes, courier offers received, fee verified, delivered, review received, proposal received/accepted/declined, job message, report outcome, support reply — each deep-links to the exact order/offer/proposal/conversation.
6. **Account area:** profile (name, bio, skills, university, photo), security (2FA methods, backup codes, sessions/devices), privacy toggles (receipts, typing, last seen), notification preferences, deactivate/delete with safeguards.
7. **Professional polish:** Help center/FAQ, Terms/Privacy/Community rules/Refund & delivery policy pages (bn+en; flag in `docs/09-ROADMAP-AND-OPEN-DECISIONS.md` that a lawyer must review), 404/500/offline pages with request id, confirmation dialogs + undo toasts for destructive actions, form autosave drafts, keyboard shortcuts help (`?`), SEO for public pages, remove every "demo/test/placeholder" string and dev leftover (`console.log`, sample data, default Vite assets).
8. **Security pass (fresh session, hostile mindset):** IDOR on every user-owned resource, XSS in titles/descriptions/messages, CSRF on cookie endpoints, open redirects (`next=`), upload checks, rate limits, `docs/SECURITY-AUDIT-USER.md` with finding → fix → test.
9. **Bug sweep:** run every user flow in a real browser (sign-up/verify/login/reset, browse, product, cart/checkout, courier offer → fee → delivery, review, sell, My listings, jobs, messages, notifications, settings), fix everything found, regression test each, log in `docs/BUGFIX-LOG.md`.

## Done when
A new user can sign up (no NID), buy, sell, see **all** their posted items in My listings, manage jobs, message with receipts, and click notifications through to the right place — with zero console errors, security report committed, and evidence pasted.

## Rules for every Phase 23 prompt
You make CampusHaat feel like a **real production product, not a demo**: no placeholder/"lorem"/"demo"/"test" text, no fake data, no dead links/buttons, no console errors. Every screen has loading, empty, error and offline states. Strings in both `bn.json` and `en.json`; dark + light; 360 → 1920 px; WCAG AA; reduced-motion honoured; Lighthouse mobile ≥ 90 and main JS < 250 kB gz must not regress. Every new endpoint: explicit auth dependency, ownership/IDOR check, rate limit, schema validation, audit/log without PII, tests. No new dependency without asking (`cmdk`, `recharts`, `@floating-ui/react`, `framer-motion` approved). Read the current code before changing anything; do not assume file names. Plan mode first: show the plan, wait for my OK, tests first, small commits, evidence at the end (`make lint test build`, Playwright screenshots at 390/768/1280 px, bn+en, light+dark).
