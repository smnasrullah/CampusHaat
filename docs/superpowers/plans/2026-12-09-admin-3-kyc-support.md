# Admin console part 3: KYC review and support inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The NID review shows everything an admin needs to decide (what the account typed, duplicate-NID warnings,
rotatable photos, filters, ages) with a reason on every view, and the support inbox gets named assignees, internal
notes, photo replies, filters, search, ages and bulk resolve.

**Architecture:** Extend the existing routes in `backend/app/api/routers/admin.py`, `services/support_reports.py` and
`services/chat.py`; one new table (`support_notes`, migration 0023) sealed through `services/chat_keys.py`. Web changes
stay in `pages/admin/KycReview.tsx`, `pages/admin/AdminPages.tsx` (`AdminApplications`) and
`features/messenger/AdminReports.tsx` / `Thread.tsx`; every new string in `i18n/audit.*`.

**Tech Stack:** FastAPI, SQLAlchemy 2 async, Alembic, Pydantic v2, pytest (SQLite); React 19, TanStack Query, vitest + msw.

**Spec:** `docs/superpowers/specs/2026-12-09-admin-console-design.md` §3 (KYC and role approvals) and §4 (Support inbox);
source prompt `prompts/phase-23-4-admin-account.md` tasks 2 and 4.

## Global Constraints

- `CLAUDE.md` rules: NID data admin-only, `no-store`, every view audited; never log PII or chat/notes text; chat text
  and anything sealed with a conversation key only through `services/chat_keys.py`; admins never browse chats beyond
  `support` chats and reported messages; every `{id}` route has an auth dependency and a test; bn + en; 360 px, light +
  dark, reduced motion; no demo data; no new dependency; never edit an applied migration (next is `0023`).
- First-load JS stays under the 256,000-byte budget (now 252,566): new admin strings go in `i18n/audit.*`, never in the
  main files.
- NID routes keep `AdminPiiUser` (personal-data rate limit); lists that show names stay audited.
- Spec §3: a pending item's view is audited with reason `verification` automatically; opening a decided one needs a
  typed reason. `a` still asks to confirm.
- Spec §4: notes are encrypted with the conversation's key and never reach the account; the report list never holds
  message text; search is by account name, never by message text.

## Review Focus

1. A decided KYC's photo fetched straight from `/admin/kyc/{id}/file/front` without a reason → refused like the detail
   (Task 3 tests the file route too).
2. A note's text never reaches the account: not in `/conversations/{id}/messages`, not in a notification, not over the
   socket, not in a log line → Task 7 asserts the user's history and notifications after a note.
3. Bulk resolve with ids already resolved, unknown or repeated → resolved ones untouched (no second notice), unknown
   ones reported back, nothing half-done → Task 6.
4. Name search with `%`, `_` or Bangla text → literal match, no wildcard injection → Task 5.
5. The same NID on a delivery account that was later blocked or closed still warns on the shop submission → Task 2.

---

### Task 1: The KYC queue filters by type and age, in one query

**Files:** Modify `backend/app/api/routers/admin.py` (`kyc_queue`), `frontend/src/pages/admin/KycReview.tsx`,
`i18n/audit.*`. Test `backend/tests/test_admin_kyc.py` (create), `frontend/src/pages/admin/KycReview.test.tsx`.

**Interfaces:**
- `GET /admin/kyc?view=pending|decided&account_type=delivery|shop` (`view` default `pending`; `decided` = approved or
  rejected, newest decision first, at most 200; pending oldest first). Rows: today's fields + `reviewed_at`,
  `status`. One query (submission joined with user), not one per row.
- Web: chips `All · Delivery · Shop` and `All · Over 24 h · Over 3 days` filter the loaded list; each row shows
  `ageLabel(submitted_at)` (from `pages/admin/shared.tsx`); a `Pending · Decided` switch picks `view`.

- [ ] **Step 1: Tests.** Backend: pending lists only submitted delivery/shop rows oldest first; `account_type=shop`
  keeps only shops; `view=decided` lists approved and rejected, newest first; the query count is the same for 1 and 3
  rows (`count_queries`). Web: the shop chip hides the delivery row; the age chip "Over 3 days" keeps only a 4-day-old
  row; each row shows its age.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `tests/test_admin_kyc.py tests/test_kyc*.py`, `src/pages/admin`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): KYC queue filters by type and age`.

### Task 2: What the account typed, and duplicate-NID warnings

**Files:** Modify `backend/app/api/routers/admin.py` (`kyc_detail`), `backend/app/schemas/api.py`, `KycReview.tsx`,
`i18n/audit.*`. Test `test_admin_kyc.py`, `KycReview.test.tsx`.

**Interfaces:** `kyc_detail` adds
- `account`: delivery → `{vehicle, base_area, address}` (area name); shop → `{shop_name, address, area}`;
- `name_matches: bool` (`full_name` and `name_on_nid` equal after case-folding and collapsing spaces);
- `warnings: list[{kind: "other_type" | "rejected_before", account_type, status, submitted_at, user_id}]`:
  other submissions with the same `nid_idx` on another account type (any status, any account state), and earlier
  REJECTED submissions with the same `nid_idx` (any type, this user included). Never another account's NID or photos.
- Web: two columns "Typed by the account" / "On the NID" (name, then the rest), a mismatch badge, warnings in an
  `Alert tone="warn"` above the photos.

- [ ] **Step 1: Tests.** Backend (submissions inserted through `/kyc` as `tests/test_kyc*.py` does): a shop submission
  whose NID is on a delivery account that is now CLOSED → one `other_type` warning naming `delivery`; a user whose
  first submission was rejected and who submits the same NID again → `rejected_before`; a clean one → `[]`;
  `name_matches` true for `"Rahim  uddin"` vs `"RAHIM UDDIN"`, false otherwise; `account` has the delivery fields.
  Web: the warning and the mismatch badge render; typed and NID names sit side by side.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement (one query for the warnings).
- [ ] **Step 4:** Run as Task 1. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): KYC review shows typed data and duplicate NIDs`.

### Task 3: A reason on every NID view; rotate the photos

**Files:** Modify `backend/app/api/routers/admin.py` (`kyc_detail`, `kyc_file`), `KycReview.tsx`, `i18n/audit.*`.
Test `test_admin_kyc.py`, `KycReview.test.tsx`.

**Interfaces:**
- `GET /admin/kyc/{id}` and `/admin/kyc/{id}/file/{which}` take `reason: str | None` (query, 3..200). Pending: the
  audit row gets `reason="verification"` whatever is sent. Decided: no reason → `400 reason_required` and **no** audit
  row of a view; with a reason → audited with it. File paths in the detail response carry the same `?reason=`.
- Web: in the Decided view, picking a row first opens a `ReasonModal` ("Why are you opening this?"); the reason is kept
  for that row only. Photos get a rotate button (90° steps, `transform: rotate`) beside zoom.

- [ ] **Step 1: Tests.** Backend: pending detail → audit `admin.kyc_view` with `reason == "verification"`; approved
  detail without reason → 400 `reason_required`, no `admin.kyc_view` row; with reason → 200 and the audit carries it;
  the file route of a decided one without reason → 400, with → 200 `no-store`. Web: opening a decided row asks for the
  reason before any `/admin/kyc/{id}` request; rotate turns the image (style `rotate(90deg)`).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run as Task 1. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): every NID view is audited with a reason; rotate photos`.

### Task 4: Role approvals filter by type and show their age

**Files:** Modify `backend/app/api/routers/admin.py` (`applications`, `_application_row`), `AdminPages.tsx`
(`AdminApplications`), `i18n/audit.*`. Test `test_admin_kyc.py`, `frontend/src/pages/admin/AdminApplications.test.tsx`.

**Interfaces:** `GET /admin/applications?account_type=` filter; rows built without one query per row. Web: type chips
and an age badge from the account's `created_at`.

- [ ] **Step 1: Tests.** Backend: `account_type=delivery` keeps only couriers; query count the same for 1 and 3. Web:
  the chip filters, the age badge renders.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run as Task 1 plus `tests/test_applications*.py` if present (`ls backend/tests | grep -i applic`).
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): role approvals filter by type and show age`.

### Task 5: Support queue: category, name search, ages, a named assignee

**Files:** Modify `backend/app/services/support_reports.py` (`queue`), `backend/app/api/routers/admin.py`
(`support_reports_queue`, new `GET /admin/admins`), `backend/app/schemas/api.py`, `frontend/src/lib/api.ts`,
`features/messenger/AdminReports.tsx`, `i18n/audit.*`. Test `backend/tests/test_admin_support.py` (create),
`frontend/src/features/messenger/AdminReports.test.tsx` (extend if it exists, else create).

**Interfaces:**
- `GET /admin/support/reports` adds `category: SupportReportCategory | None`, `q: str | None` (1..60, account full name,
  case-insensitive, `%` `_` `\` escaped, `ILIKE ... ESCAPE '\'`). Never searches message text.
- `GET /admin/admins` → `[{id, full_name}]` of ACTIVE admin accounts (`AdminUser`), for the assignee picker.
- Web: category chips, a search box (debounced), `ageLabel(created_at)` badge per row, an "Assign to…" `Select` of
  admins (keeps "Assign to me" as the first choice).

- [ ] **Step 1: Tests.** Backend: category filter; `q="rah"` finds "Rahim", `q="%"` finds nobody without a `%` in the
  name, `q` with Bangla letters matches a Bangla name; `/admin/admins` lists admins only and is 403 for a user;
  PATCH with another admin's id assigns them (exists: assert once). Web: the category chip sends `category`, typing a
  name sends `q`, the picker assigns the chosen admin, rows show an age.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `tests/test_admin_support.py tests/test_support*.py`, `src/features/messenger`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): support queue filters, name search, ages and assignees`.

### Task 6: Bulk resolve

**Files:** Modify `support_reports.py` (`resolve_many`), `admin.py` (`POST /admin/support/reports/resolve`),
`schemas/api.py` (`SupportBulkResolveIn(ids: list[uuid.UUID], 1..100 unique)`), `AdminReports.tsx`, `i18n/audit.*`.
Test `test_admin_support.py`, `AdminReports.test.tsx`.

**Interfaces:** `resolve_many(db, admin, ids) -> {resolved: [ids], already: [ids], missing: [ids]}`: each open / in
progress report becomes RESOLVED with `resolved_at/by` and one `support_resolved` notice; resolved ones are left alone;
unknown ids listed. One audit row `admin.support_bulk_resolve` with the counts. Web: a checkbox per row and a "Resolve
selected (n)" button; afterwards a toast with the counts.

- [ ] **Step 1: Tests.** Backend: two open + one resolved + one unknown id (+ a repeat) → resolved 2, already 1,
  missing 1, exactly two notices; 101 ids → 422; a user token → 403. Web: select two, resolve, request body has both
  ids, list refreshes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run as Task 5. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): resolve support reports in bulk`.

### Task 7: Internal notes, sealed with the conversation key

**Files:** Create `backend/alembic/versions/0023_support_notes.py`, `backend/app/services/support_notes.py`,
`backend/tests/test_migration_0023.py`; modify `backend/app/models/social.py` (`SupportNote`),
`backend/app/models/__init__.py`, `backend/app/services/chat_keys.py` (`seal_note`, `open_notes`),
`admin.py` (routes), `schemas/api.py`, `AdminReports.tsx` (notes panel), `i18n/audit.*`. Test `test_admin_support.py`,
`AdminReports.test.tsx`.

**Interfaces:**
- `support_notes(id uuid pk, conversation_id fk conversations ON DELETE CASCADE, author_id fk users, nonce bytes,
  body_ct bytes, key_version int, created_at)`, index on `conversation_id`.
- `chat_keys.seal_note(db, note, text)` / `open_notes(db, notes) -> dict[id, str]`; associated data =
  `msgcrypto.message_aad(conversation_id, note.id, author_id) + b"|note"` (a note can never be passed off as a message).
- `GET /admin/support/{conv_id}/notes` → `[{id, author_id, author_name, body, created_at}]` oldest first, audited
  `admin.support_notes_view`; `POST` `{body: 1..2000}` → 201, audited `admin.support_note_add` (never the text). Both 404
  unless the conversation is a `support` one. No edit or delete.
- Web: a collapsible "Internal notes" panel above the thread in the report view, clearly marked "Only admins see this".

- [ ] **Step 1: Tests.** Backend: add a note → listed with its text and author; the stored `body_ct` does not contain
  the text; the account's `/conversations/{id}/messages` and `/notifications` do not contain it; a note on a non-support
  conversation → 404; user token → 403; migration 0023 up/down/up. Web: the panel lists notes, adds one, shows the
  "only admins" line.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `tests/test_admin_support.py tests/test_chat*.py tests/test_migration_0023.py`,
  `src/features/messenger`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): internal notes on support chats`.

### Task 8: Photo replies

**Files:** Modify `backend/app/services/chat.py` (`admin_support_attachment`), `admin.py`
(`POST /admin/support/{conv_id}/attachments`), `frontend/src/features/messenger/Thread.tsx` (+ the outbox send path it
uses for photos), `i18n/*` if a string is new. Test `test_admin_support.py`, the messenger Thread test (grep
`describe(` in `src/features/messenger/*.test.tsx` for the one that covers photos).

**Interfaces:** same multipart form as `POST /conversations/{id}/attachments` (`file`, `body`, `client_msg_id`); sent
`as_admin=True` through `send_attachment`'s steps (re-encode, seal with the conversation key, private storage), then
`support_reports.on_admin_reply`; audited `admin.support_reply` with `photo=True`. The account is notified as for a text
reply and can open the photo through its own attachment route.

- [ ] **Step 1: Tests.** Backend: an admin photo reply → 201, `from_admin`, one attachment; the account fetches it
  (200); the account has a message notification; a non-image → 400 as for users; on a non-support conversation → 404.
  Web: in admin mode the composer offers a photo and posts to `/admin/support/{id}/attachments`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement (share the re-encode/seal/store part with `send_attachment` rather than copying it).
- [ ] **Step 4:** Run as Task 7. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): photo replies in support chats`.

### Task 9: Docs and the whole check

**Files:** `docs/06-SECURITY.md` (view reasons, notes encryption), `docs/05-DATA-MODEL.md` (`support_notes`),
`docs/03-WORKFLOWS.md` (support flow: notes, bulk resolve), `docs/09-ROADMAP-AND-OPEN-DECISIONS.md` (decision 43:
part 3 line).

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** `make lint test build` (backend in the background) and `npm run budget`. Expected: all pass.
- [ ] **Step 3:** Commit `docs(admin): KYC review and support inbox`.
