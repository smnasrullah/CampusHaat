# Admin console part 4: moderation and platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins moderate from one place: reports that link to what they are about, bulk actions, listing takedown
with a reason, user actions each with a reason, strikes that are recorded (never automatic), and an appeal path for a
blocked / suspended / closed account. The platform screens cover institutions, categories, delivery-rule history,
announcements and a read-only settings page.

**Architecture:** Extend `routers/admin.py` and the existing services (`listings.py`, `support_reports.py`,
`signin.py`, `seed/seed.py`). New logic in new services: `services/strikes.py`, `services/appeals.py`,
`services/announcements.py`. Three migrations: `0024_strikes`, `0025_reference_edits` (institution / category
columns), `0026_announcements`. Appeals reuse the support chat (`support_reports` with category `appeal`): no new
table. Web: new screens in a new file `pages/admin/Moderation.tsx` (listings) and `pages/admin/Platform.tsx`
(institutions, categories, announcements, settings), registered in `App.tsx` and `navConfig.ts`; the public appeal
page `pages/public/Appeal.tsx` (lazy route); the announcement banner in the app shell.

**Tech Stack:** FastAPI, SQLAlchemy 2 async, Alembic, Pydantic v2, pytest (SQLite); React 19, TanStack Query, vitest + msw.

**Spec:** `docs/superpowers/specs/2026-12-09-admin-console-design.md` §5 (Moderation and users) and §6 (Platform);
source prompt `prompts/phase-23-4-admin-account.md` tasks 6 and 7; decision 43 in `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`.

## Global Constraints

- `CLAUDE.md` rules: every route has an explicit auth dependency and every `{id}` route a test; lookups by email /
  phone scoped by account type (`accounts.find_user`), another type answers like no account; no PII, tokens or codes
  in logs; money untouched in this part; bn + en; 360 px, light + dark, reduced motion; no demo data; no new
  dependency; never edit an applied migration (next is `0024`).
- First-load JS stays under the 256,000-byte budget (246.7 kB gz now): admin strings in `i18n/audit.*`, the appeal
  page's strings in `i18n/later.*`; only the announcement banner sits in the first-load bundle and its text comes
  from the server.
- Decision 43: strikes are recorded on an upheld report or a takedown, expire after 90 days, never suspend anything;
  an admin can withdraw one. Appeals: a blocked, suspended or closed account (never an admin account) proves its
  password **and** a code, gets no session, only a single-use 15-minute appeal token good for one message, which
  lands in the support inbox as category `appeal`; one open appeal per account.
- Spec §6: slugs never change; the seed never overwrites an admin's edit; settings are shown read-only, allowlisted
  non-secret values only.
- Every admin action that changes something is audited with its reason (never the reason in a log line).

## Review Focus

1. An appeal token used twice, after 15 minutes, by another account, or for an open / admin account → refused; the
   appeal endpoints answer an unknown account, a wrong password and an account of another type exactly alike →
   Task 5 tests each.
2. A strike on an order or user report whose subject cannot be told (an order has two sides) → no strike, never a
   strike on the reporter → Task 2 tests the mapping per target type.
3. A seeded category deleted by an admin comes back after `make seed`; an admin's rename or deactivation is undone by
   the seed → Tasks 7 and 8 re-run `seed_reference` and assert the admin's state survives.
4. A taken-down listing: the seller sees the reason; buyers and search never see the listing; restore brings it back
   paused, not on sale → Task 3.
5. An announcement for shops only never reaches a user or a guest; one past its end or switched off is never served →
   Task 10.

---

### Task 1: Strikes

**Files:** Create `backend/alembic/versions/0024_strikes.py`, `backend/app/services/strikes.py`,
`backend/tests/test_admin_moderation.py`, `backend/tests/test_migration_0024.py`; modify `backend/app/models/user.py`
(`Strike`), `models/__init__.py`, `routers/admin.py`, `schemas/api.py`, `pages/admin/AdminPages.tsx` (`AdminUsers`),
`i18n/audit.*`. Test `frontend/src/pages/admin/AdminUsers.test.tsx` (create).

**Interfaces:**
- `strikes(id, user_id fk users CASCADE, reason str 3..300, source_type 'report'|'listing', source_id uuid,
  created_by fk users, created_at, expires_at, withdrawn_at null, withdrawn_by null, withdraw_reason null)`, index
  `(user_id, expires_at)`. `STRIKE_DAYS = 90` in `services/strikes.py`.
- `strikes.add(db, user_id, source_type, source_id, reason, admin) -> Strike | None` (None when the same source
  already has a strike: idempotent); `strikes.withdraw(db, strike_id, admin, reason)`;
  `strikes.active_counts(db, ids) -> dict[uuid, int]` (one query; not withdrawn, `expires_at > now`).
- `GET /admin/users/{id}/strikes` → all of them, newest first, each `{id, reason, source_type, source_id, created_at,
  expires_at, active, withdrawn_at, withdraw_reason, created_by_name}`; `POST /admin/strikes/{id}/withdraw {reason}`
  → audited `admin.strike_withdraw`. `GET /admin/users` rows gain `strikes` (active count).
- Web: a strike count badge on the user row; "Strikes" opens a dialog listing them with Withdraw (reason).

- [ ] **Step 1: Tests.** A strike added twice for one source → one row; `active_counts` ignores withdrawn and
  expired (clock moved 91 days); withdraw needs a reason (422 without), is audited, 404 for an unknown id; a user
  token → 403 on both routes; the user list count matches; migration 0024 up / down / up. Web: the badge shows the
  count, withdraw sends the reason.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `tests/test_admin_moderation.py tests/test_migration_0024.py`, `src/pages/admin`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): strikes, recorded and withdrawable`.

### Task 2: The reports queue: who it is about, take down from a report, bulk actions

**Files:** Modify `routers/admin.py` (`list_reports`, `resolve_report`, new bulk route), `schemas/api.py`
(`ReportOut` gains fields; `ReportResolveIn` gains `take_down: bool = False`, `strike: bool = True`),
`services/strikes.py` (`subject_of`), `AdminPages.tsx` (`AdminReports`), `i18n/audit.*`. Test
`test_admin_moderation.py`, `frontend/src/pages/admin/AdminReports.test.tsx` (create).

**Interfaces:**
- `strikes.subject_of(db, target_type, target_id) -> uuid | None`: user → itself; listing → `seller_id`; posting →
  its owner; shop → its owner; message → its sender (never a system message); delivery → the courier; order → None
  (two sides: the admin strikes by hand from the user screen).
- `GET /admin/reports?status=` rows gain `subject_id`, `subject_name`, `target_label` (listing title, posting title,
  shop name, order number; never message text), `age` comes from `created_at`. Names in one query.
- `POST /admin/reports/{id}/resolve`: `status=resolved` is "upheld": adds a strike to the subject (unless
  `strike=false`); `take_down=true` on a listing report also removes the listing with `admin_note` as the reason
  (required, 3..300, else 400 `reason_required`), all in one transaction.
- `POST /admin/reports/bulk {ids 1..100, status 'resolved'|'dismissed'}` → `{done, already, missing}`; bulk
  "resolved" adds strikes as single resolve does; one audit row with the counts.
- Web: target cell links to the record (listing → `/listing/{id}`, order → `/admin/orders/{id}`, user →
  `/admin/users?item={id}`, message → the existing reported-messages dialog); subject name and strike count; checkbox
  per row, "Resolve selected" / "Dismiss selected"; "Take down listing" (reason dialog) on listing reports.

- [ ] **Step 1: Tests.** `subject_of` per target type (order → None, message from another person → the sender); an
  upheld listing report strikes the seller once and a dismissed one never; take down from the report removes the
  listing, notifies the seller and needs a reason; bulk with resolved + unknown + repeat ids; user token 403. Web:
  bulk sends both ids; take down sends the reason; the target links.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run as Task 1. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): reports name their subject, take down from a report, act in bulk`.

### Task 3: The listings screen

**Files:** Modify `services/listings.py` (`admin_search`, `remove_by_admin` gains the strike), `routers/admin.py`
(`GET /admin/listings`), `schemas/api.py`; create `frontend/src/pages/admin/Moderation.tsx` (`AdminListings`) and
its test; modify `App.tsx`, `navConfig.ts`, `Shortcuts.tsx` label map, `i18n/audit.*`.

**Interfaces:**
- `GET /admin/listings?q=&status=&limit=&offset=` → `[{id, title, status, seller_id, seller_name, price, created_at,
  removed_reason}]`; `q` matches title or seller name (escaped with `support_reports.like_pattern`), newest first.
- `POST /admin/listings/{id}/remove {reason}` now also adds a strike (`source_type='listing'`, one per listing);
  restore leaves the strike (an admin withdraws it separately).
- Web `/admin/listings`: search box, status chips (all / active / removed), take down (reason dialog, the hint says
  the seller sees it), restore.

- [ ] **Step 1: Tests.** Search by title and by seller name, `%` literal; a takedown strikes the seller once; the
  seller's own listing view shows `removed_reason`; the public listing page and search answer 404 / omit it; restore
  → `paused` (or `sold` at quantity 0); user token 403. Web: search sends `q`, take down sends the reason, restore.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `test_admin_moderation.py tests/test_listings*.py`, `src/pages/admin`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): listings screen with takedown and restore`.

### Task 4: Users: a reason for every action, filters

**Files:** Modify `routers/admin.py` (`list_users`, `unblock_user`, `reopen_account`), `schemas/api.py`
(`ReasonCodeIn(AdminCodeIn): reason 3..500`), `AdminPages.tsx` (`AdminUsers`), `i18n/audit.*`. Test
`test_admin_moderation.py`, `AdminUsers.test.tsx`.

**Interfaces:**
- `POST /admin/users/{id}/unblock` and `/reopen` take `ReasonCodeIn` (reason required, code only for admin
  targets); audited with the reason. `list_users` name search uses `like_pattern`; filters `status`,
  `account_type` already exist; add `has_strikes: bool`.
- Web: status and type chips; Unblock / Reopen open a reason dialog (the code field appears for admin targets, as
  block does today); `?item=` highlights a row (used by report links).

- [ ] **Step 1: Tests.** Unblock / reopen without a reason → 422; with → audited reason; `q="%"` literal;
  `has_strikes`; user token 403. Web: chips send `status` / `account_type`; unblock sends the reason.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run as Task 1 plus
  `tests/test_security_audit.py tests/test_admin*.py`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): user actions need a reason; user filters`.

### Task 5: Appeals (server)

**Files:** Create `backend/app/services/appeals.py`, `backend/tests/test_appeals.py`; modify `models/enums.py`
(`SupportReportCategory.APPEAL`, `NotifyEvent.APPEAL`), `services/signin.py` (email-code send branch `appeal`),
`services/notifications.py` (`appeal_decided` → `NotifyEvent.APPEAL`, delivered to closed / blocked / suspended
accounts like `KYC`), the mail templates for `appeal_decided` (bn + en), `routers/auth.py` (or a new
`routers/appeals.py`), `routers/admin.py`, `schemas/api.py`.

**Interfaces:**
- `POST /appeals/start {account_type, identifier, password}` → same anti-enumeration as login (unknown, wrong
  password, other type, locked: `401 invalid_credentials`, decoy hash); an open account → `400 account_open`; an
  admin account → `401 invalid_credentials`; a blocked / suspended / closed one → `{appeal_mfa_token (JWT "appeal",
  10 min), methods}`. Rate-limited like login.
- `POST /auth/email-code/send` with `purpose="appeal"` and the appeal mfa token sends the email code (no
  `check_account_open`).
- `POST /appeals/verify {appeal_mfa_token, method, code}` → `_prove(..., Purpose.LOGIN)`; success →
  `{appeal_token}`: 32 random bytes, stored as `appeal:<sha256>` in the KV store for 15 min with the user id;
  wrong code counts as a login failure (lock-out rules apply).
- `POST /appeals {appeal_token, text 10..1500}` → consumes the token (single use, atomic delete), refuses when the
  account already has an open or in-progress `appeal` report (`409 appeal_open`), writes the text into the
  account's support chat through `support_reports.create(..., category=APPEAL)` (the chat rules apply), notifies
  admins. Answers `201 {received: true}` only: no session, no chat id.
- `POST /admin/appeals/{report_id}/decide {outcome 'reopen'|'uphold', reason 3..500, totp_code?}` → `reopen` runs the
  same change as unblock / reopen for the account's status; `uphold` leaves it; both resolve the report, notify
  `appeal_decided` (email even though the account is not open) and audit `admin.appeal_decide`.
- `support_reports.create` refuses category `appeal` from the normal `POST /support/reports` (`400`).

- [ ] **Step 1: Tests.** Each refusal in Review Focus 1; the happy path for blocked, suspended and closed accounts;
  token single use and 15-minute expiry (clock); a second appeal while one is open → 409; the appeal appears in
  `GET /admin/support/reports?category=appeal`; decide reopen → the account can log in; decide uphold → still
  blocked, report resolved; the decided mail is queued for the blocked account; no log line holds the token or
  code; a normal report with category `appeal` → 400.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `tests/test_appeals.py
  tests/test_support*.py tests/test_auth*.py tests/test_signin*.py`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(auth): appeals for blocked, suspended and closed accounts`.

### Task 6: Appeals (web)

**Files:** Create `frontend/src/pages/public/Appeal.tsx` and its test; modify `App.tsx` (route `/appeal`, lazy),
the login screen (an `account_blocked` / `account_suspended` / `account_closed` error links to `/appeal`),
`features/messenger/AdminReports.tsx` (category `appeal` chip, "Reopen account" / "Keep closed" with a reason),
`features/messenger/ReportDialog.tsx` (never offers `appeal`), `i18n/later.*`, `i18n/audit.*`.

**Interfaces:** Page steps: account type + Gmail / phone + password → method + code (email code button when that
method is offered) → the message (10..1500) → "Your appeal was sent. We will email you the decision." Nothing is
stored in the browser except in memory.

- [ ] **Step 1: Tests.** The three steps call the three endpoints in order with the right tokens; a 409 shows
  "An appeal is already waiting"; the login error links to the page; the admin's decide buttons send outcome and
  reason; the report dialog has no `appeal` chip.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `src/pages/public
  src/features/messenger src/pages/auth`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): the appeal page and the admin's appeal decision`.

### Task 7: Institutions: edit and deactivate, safe from the seed

**Files:** Create `backend/alembic/versions/0025_reference_edits.py`, `backend/tests/test_admin_platform.py`,
`backend/tests/test_migration_0025.py`; modify `models/geo.py` (`Institution.admin_edited_at`),
`models/catalog.py` (`Category.deleted_at`), `seed/seed.py`, `routers/admin.py`, `schemas/api.py`; create
`frontend/src/pages/admin/Platform.tsx` (`AdminInstitutions`) and its test; `App.tsx`, `navConfig.ts`, `i18n/audit.*`.

**Interfaces:**
- `GET /admin/institutions?q=&active=` (inactive included, unlike the public list); `PATCH
  /admin/institutions/{id}` (`name_en`, `name_bn`, `short_name`, `kind`, `city`, `area_id`, `website`, `is_active`;
  never `slug`) sets `admin_edited_at`; audited with the changed field names.
- The seed skips any institution with `admin_edited_at` set or `source == "admin"`.
- Web `/admin/institutions`: search, active filter, add (existing POST), edit dialog, deactivate / reactivate.

- [ ] **Step 1: Tests.** Edit, then `seed_reference` again → the edit stays; deactivate → gone from `GET
  /institutions` (public) and still in the admin list; `slug` in the body is ignored; migration 0025 up / down / up;
  user token 403. Web: edit sends only the changed fields; deactivate.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `tests/test_admin_platform.py
  tests/test_migration_0025.py tests/test_seed*.py tests/test_reference*.py`, `src/pages/admin`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): edit and deactivate institutions`.

### Task 8: Categories

**Files:** Modify `routers/admin.py`, `routers/reference.py` (hide deleted), `seed/seed.py` (a deleted slug stays
deleted: the slug still exists, so it is never re-added), `schemas/api.py`, `Platform.tsx` (`AdminCategories`),
`i18n/audit.*`. Test `test_admin_platform.py`, `Platform.test.tsx`.

**Interfaces:**
- `GET /admin/categories` (tree, deleted excluded); `POST /admin/categories {kind, parent_id?, name_en, name_bn}`
  (slug made from `name_en` once, unique, never changed); `PATCH /admin/categories/{id} {name_en?, name_bn?}`;
  `POST /admin/categories/reorder {parent_id?, ids}` (sets `sort`); `DELETE /admin/categories/{id}` → `409
  category_in_use` when a listing (any status) or a child uses it, else sets `deleted_at`. All audited.
- Web `/admin/categories`: the tree per kind, add, rename, up / down buttons, delete (disabled with the reason when
  in use).

- [ ] **Step 1: Tests.** Delete in use → 409; unused → hidden from `GET /categories`; seed again → still hidden;
  rename keeps the slug; reorder; user token 403. Web: rename, move up, delete.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run as Task 7. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): manage categories`.

### Task 9: Delivery rules history

**Files:** Modify `routers/admin.py` (`GET /admin/delivery-rules`), `AdminPages.tsx` (`AdminRules`), `i18n/audit.*`.
Test `test_admin_platform.py`, `frontend/src/pages/admin/AdminRules.test.tsx` (create).

**Interfaces:** `GET /admin/delivery-rules` → every version, newest first, with `acknowledged` (couriers who
acknowledged that version) and `couriers` (approved couriers). Web: the form starts from the latest version's
text; the history lists versions with dates and the acknowledgement count; a version opens read-only.

- [ ] **Step 1: Tests.** Two publishes → two versions, only the latest active; counts; user token 403. Web: the form
  is prefilled; the history shows both.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `test_admin_platform.py
  tests/test_delivery*.py`, `src/pages/admin`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): delivery rules history`.

### Task 10: Announcements

**Files:** Create `backend/alembic/versions/0026_announcements.py`, `backend/app/services/announcements.py`,
`backend/tests/test_announcements.py`, `backend/tests/test_migration_0026.py`; modify `models/social.py`
(`Announcement`), `routers/admin.py`, `routers/public.py`, `schemas/api.py`; create
`frontend/src/components/AnnouncementBanner.tsx` and its test; modify the app shell layout, `Platform.tsx`
(`AdminAnnouncements`), `i18n/audit.*`.

**Interfaces:**
- `announcements(id, text_en 1..300, text_bn 1..300, audience JSON list of 'guest'|'user'|'delivery'|'shop', starts_at,
  ends_at null, is_active, created_by, created_at, updated_at)`.
- Admin: `GET/POST /admin/announcements`, `PATCH /admin/announcements/{id}` (text, audience, dates, `is_active`);
  audited.
- Public: `GET /announcements/current` (optional auth) → the active ones for the caller's audience now, newest first,
  at most 3, `{id, text_en, text_bn}`; `Cache-Control: no-store` for signed-in callers.
- Banner: the text in the current language, plain text (no HTML), a dismiss button that remembers the id in
  `localStorage` (`dismissedAnnouncements`), `role="status"`, works at 360 px.

- [ ] **Step 1: Tests.** Audience filter per account type and guests; before start, after end and switched off are
  not served; admins see none; migration 0026 up / down / up; user token 403 on the admin routes. Web: the banner
  shows the bn text in Bangla, dismiss hides it and remembers; the admin form sends both texts and the audience.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `tests/test_announcements.py
  tests/test_migration_0026.py`, `src/components src/pages/admin`, `npm run budget`. Expected: PASS, budget held.
- [ ] **Step 5:** Commit `feat: announcements`.

### Task 11: The settings page

**Files:** Modify `routers/admin.py` (`GET /admin/settings`), `Platform.tsx` (`AdminSettings`), `i18n/audit.*`. Test
`test_admin_platform.py`, `Platform.test.tsx`.

**Interfaces:** `GET /admin/settings` → `[{key, value, group}]` from an explicit allowlist in the router:
`verification_methods`, `feedback_form_url`, `kyc_grace_days`, `support_reports_per_hour`,
`chat_attachments_per_hour`, `admin_session_hours`, `admin_idle_minutes`, `admin_payout_stepup_amount`,
`admin_ip_allowlist` (shown as a count, never the addresses), `rate_limit_enabled`. Read-only; audited view.

- [ ] **Step 1: Tests.** The keys are exactly the allowlist; no value contains a secret-looking key name (`key`,
  `secret`, `password`, `token`, `dsn`); user token 403. Web: the page lists them grouped, nothing editable.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run as Task 7. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): read-only settings page`.

### Task 12: Docs and the whole check

**Files:** `docs/03-WORKFLOWS.md` (moderation, strikes, appeals with a sequence diagram), `docs/05-DATA-MODEL.md`
(`strikes`, `announcements`, the new columns), `docs/06-SECURITY.md` (appeal token, settings allowlist),
`docs/09-ROADMAP-AND-OPEN-DECISIONS.md` (decision 43: part 4 line).

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** `make lint test build` (backend in the background) and `npm run budget`. Expected: all pass.
- [ ] **Step 3:** Commit `docs(admin): moderation and platform`.
