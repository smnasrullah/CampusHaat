# Admin cockpit (Phase 12) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin can see how the marketplace is doing, export it, moderate with real consequences and manage couriers.

**Architecture:** Thin routers over new services (`paging`, `analytics`, `exports`, `moderation`, `appeals`, `couriers`). Live SQL, no summary tables. New admin routes go in new router files under the same `/admin` prefix, because `routers/admin.py` is already 683 lines.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, Alembic, Pydantic v2, openpyxl (new); React 19, TanStack Query, Recharts (new), Tailwind tokens.

**Spec:** [docs/superpowers/specs/2026-11-28-admin-analytics-design.md](../specs/2026-11-28-admin-analytics-design.md). Read it with this plan; definitions there are binding.

## Global Constraints
- All `CLAUDE.md` rules. Money is `Decimal`, returned as exact strings. Datetimes tz-aware UTC.
- Only new dependencies: `openpyxl`, `recharts`.
- Every new route uses `AdminUser`, `CurrentUser` or the appeal dependency, and has a refusal test; every `{id}` route has an ownership or not-found test.
- Every new error code, audit action and notification type gets `en.json` and `bn.json` text (`npm run i18n` enforces it).
- UI: 360 px, dark and light, reduced motion, design tokens only. Read the `dataviz` skill before any chart code.
- Queries work on SQLite and PostgreSQL.
- Business days are UTC+6 with a fixed offset: `DHAKA = timezone(timedelta(hours=6))` (no `zoneinfo`; Windows has no tz data without another package).
- Strikes: limit `3`, expiry `90` days. Page size default `25`, max `100`. Range default 30 days, max `366`. Export cap `50_000` rows. Bulk reports max `100`. Appeal text `10..2000`. Appeal token `15` minutes. Non-admin list cap `200`.
- The folder is **not a git repository**: where a task ends, run its checks (the "checkpoint"). If git is set up first, commit at each checkpoint.

**Commands** (Windows): backend `backend/.venv/Scripts/python -m pytest tests/<file> -q` and `backend/.venv/Scripts/ruff check .`, both from `backend/`. Frontend from PowerShell after `Set-Location -LiteralPath 'D:\Git\CampusHaat\frontend'`: `npm test`, `npx tsc --noEmit`, `npm run i18n`, `npm run build`. Never rewrite files with PowerShell `Get-Content`/`Set-Content` (it mangles Bangla).

## Review Focus
1. The admin acts on the last row of the last page: the table shows the new last page, not an empty one (Task 3).
2. A name or reason holding a control character (e.g. `\x0b`): the XLSX export still succeeds; openpyxl raises on these by default (Task 7).
3. An export of a range with no rows: a valid file with the header row (Task 7).
4. A manual suspension placed on a strike-suspended account, then the strikes expire: the account stays suspended (Task 9).
5. A strike expires or is revoked between appeal login and sending the appeal: a clear refusal, no appeal row (Task 10).

---

## Stage 1: tables

### Task 1: Paged admin lists (backend)
**Files:** Create `backend/app/services/paging.py`, `backend/tests/test_admin_paging.py`. Modify `backend/app/api/routers/admin.py`, `backend/tests/helpers.py`, the tests that read these lists, `e2e/support/fixtures.ts`, `e2e/tests/h-role-guards.spec.ts` if shapes are read there.

**Interfaces (produces):**
- `PageParams(page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100))`; `Paging = Annotated[PageParams, Depends()]`
- `async paginate(db, stmt, p: PageParams) -> tuple[list, int]` (total = count over `stmt` without order/limit); `slice_page(rows: list, p) -> tuple[list, int]`; `page_of(items: list, total: int, p) -> dict` returning `{items,total,page,page_size}`
- Every endpoint below returns that shape and accepts these filters. Order is stable (existing order, then `id`). Queues stay oldest first.

| Endpoint | Filters |
|---|---|
| `/admin/users` | `status`, `q` |
| `/admin/orders` | `status`, `fulfillment`, `q` (order number) |
| `/admin/payments` | `status` (default submitted), `method`, `q` (TrxID) |
| `/admin/payouts` | `payee_kind`, `q` (TrxID) |
| `/admin/payouts/due` | `payee_kind`, `q` (payee name); `slice_page` |
| `/admin/refunds` | `status` |
| `/admin/reports` | `status`, `target_type`, `q` (reason, details) |
| `/admin/kyc` | `status`, `q` (name) |
| `/admin/recovery` | `status` |
| `/admin/roles/pending` | `role`, `q` (name) |
| `/admin/contracts/disputed` | `q` (title) |
| `/admin/audit-logs` | `action`, `target_type` |

`due.csv` stays unpaged. Audit rows that record `count` record the rows actually returned.

- [ ] **Step 1: Failing tests** in `test_admin_paging.py`, parametrised over the 12 paths:
```python
body = (await client.get(path, headers=admin["headers"])).json()
assert set(body) == {"items", "total", "page", "page_size"} and body["page_size"] == 25
assert (await client.get(path, params={"page_size": 101}, headers=admin["headers"])).status_code == 422
assert (await client.get(path, headers=user["headers"])).status_code == 403
```
plus `test_pages_do_not_overlap` (30 reports, `page_size=25`: 25 then 5, 30 distinct ids, total 30), `test_filters_cover_all_pages` (the only matching report is on page 2 unfiltered; `q` returns it on page 1), and `test_search_still_not_logged` (audit meta holds no search text).
- [ ] **Step 2:** Run; expect FAIL (lists returned).
- [ ] **Step 3:** Implement; update `helpers.approve_role` to pass `page_size=100` and read `["items"]`, and every existing test and e2e helper listed by `grep -rn "/admin/" backend/tests e2e/support e2e/tests`.
- [ ] **Step 4:** Checkpoint: full backend suite (background, about 14 min) and `ruff` pass.

### Task 2: Cap unbounded non-admin lists
**Files:** Modify `routers/orders.py` (`list_offers`, `my_payouts`, and any list without a limit), `routers/auth.py` (`list_sessions`), `services/jobs.py` (`proposal_rows`, `invite_list`, `posting_team` query, `saved_searches`), `services/contracts.py` (`my_contracts`); add `MAX_ROWS = 200` to `services/paging.py`. Test: `tests/test_list_caps.py`.

Do not cap queries that drive logic (scheduler sweeps, reconciliation, ledger, notification fan-out) or reference data. Order newest first before capping where the screen shows newest first.

- [ ] **Step 1: Failing test** `test_proposal_list_is_capped` and `test_sessions_list_is_capped`: monkeypatch `paging.MAX_ROWS = 3`, create 4, assert 3 returned. Use `limit(paging.MAX_ROWS)` read at call time.
- [ ] **Step 2:** Run, FAIL. **Step 3:** Implement. **Step 4:** Checkpoint; add a roadmap line "capped at 200, no paging yet" naming the lists.

### Task 3: Paged tables, saved filters, shortcuts (frontend)
**Files:** Create `frontend/src/lib/paging.ts`, `lib/savedFilters.ts` (+ `.test.ts` each). Modify `pages/admin/shared.tsx`, `pages/admin/AdminPages.tsx`, `components/ui/DataTable.tsx`, `lib/shortcuts.ts` (+ test), `pages/admin/AdminShortcuts.tsx`, i18n files.

**Interfaces (produces):**
- `clampPage(page: number, total: number, size: number): number` (1 when total is 0)
- `listSaved(pageKey): SavedFilter[]`, `saveFilter(pageKey, name, values): boolean` (false at 10; same name replaces), `removeFilter(pageKey, name)`; `interface SavedFilter { name: string; values: Record<string,string> }`; the keys `q` and `page` are dropped before storing; storage errors are swallowed
- `useAdminList<T>(key, path, filters?)` → query of `Page<T>`, page and filters read from and written to the URL search params; changing a filter resets `page` to 1; if `page > clampPage(...)` it moves to the last page
- `AdminTable` gains `filters?: { key: string; label: string; options: { value: string; label: string }[] }[]`, `searchable?: boolean` (server `q`, debounced with `useDebounced`), a pager, a saved-filters control; the client-side `find` prop is removed
- `DataTable` gains `selected?: Set<string>`, `onSelect?: (next: Set<string>) => void` (checkbox column; `x` toggles the focused row)
- `shortcutFor`: `[` → `{kind:'page', step:-1}`, `]` → `{kind:'page', step:1}`; `SHORTCUT_PAGES` adds `e: '/admin/exports'`, `s: '/admin/appeals'`, `h: '/admin/couriers'`, `i: '/admin/listings'` (added with their routes in Tasks 8, 13, 15)

- [ ] **Step 1: Failing tests**
```ts
expect(clampPage(3, 50, 25)).toBe(2); expect(clampPage(5, 0, 25)).toBe(1);
saveFilter('reports', 'mine', { status: 'open', q: '01712345678', page: '3' });
expect(listSaved('reports')).toEqual([{ name: 'mine', values: { status: 'open' } }]);
// 11th distinct name returns false
expect(shortcutFor(']', false)).toEqual({ kind: 'page', step: 1 });
```
(vitest runs in node: stub `localStorage` with `vi.stubGlobal`.)
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Shortcuts stay off while typing or with a dialog open, and follow the existing off switch.
- [ ] **Step 4:** Checkpoint: `npm test`, `tsc`, `i18n`, `build`.

## Stage 2: dashboard

### Task 4: Analytics: range, users, KYC, orders
**Files:** Create `backend/app/services/analytics.py`, `backend/tests/analytics_factory.py`, `backend/tests/test_analytics.py`.

**Interfaces (produces):**
- `DHAKA`; `@dataclass(frozen=True) Range(start: date, end: date)` with `bounds -> tuple[datetime, datetime]` (UTC, half-open: start 00:00 Dhaka to end+1 00:00 Dhaka) and `days -> list[date]`
- `parse_range(start: date | None, end: date | None, today: date) -> Range`; errors `invalid_range` (start after end), `range_too_long` (>366 days); defaults end = today in Dhaka, start = end − 29
- `async signups(db, r) -> list[{"date","count"}]`; `async kyc(db, r, now) -> {"waiting","oldest_hours","median_wait_hours","median_review_hours"}` (hours to 1 decimal, `None` when empty); `async orders_by_status(db, r) -> list[{"status","count"}]`
- `median(values: list[float]) -> float | None` (mean of the two middle values)
- Factory: `async user(created, *, admin=False, institution_id=None, area_id=None) -> UUID`, `async order(buyer, seller, *, created, status, ...) -> UUID`, `async event(order_id, to_status, at)`, `async kyc_row(user_id, created, reviewed_at=None)`; all insert rows with explicit UTC times, nothing seeded.

- [ ] **Step 1: Failing tests**
  - `test_signups_use_dhaka_days`: users at `2026-03-01 17:59Z` and `18:00Z`; range 1–3 March → counts `[1, 1, 0]`.
  - `test_signups_skip_admins`.
  - `test_kyc_queue`: waiting rows aged 10 h, 20 h, 50 h → `waiting 3, oldest 50.0, median 20.0`; two decisions taking 4 h and 8 h in range → `median_review 6.0`; empty database → three `None`.
  - `test_orders_by_status_counts_created_in_range`.
  - `test_range_errors`: reversed → `invalid_range`; 367 days → `range_too_long`; 366 days accepted.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Group days in Python from selected timestamps or with a dialect-neutral expression; never load whole rows. **Step 4:** Checkpoint.

### Task 5: Analytics: money, delivery, disputes, tops, endpoint
**Files:** Modify `services/analytics.py`, `services/geo.py`; create `routers/admin_analytics.py`; register in `main.py`. Test: extend `test_analytics.py`.

**Interfaces (produces):**
- `services/geo.py`: `async district_map(db) -> dict[UUID, Area]` mapping any area at level ≥ 2 to its level-2 ancestor
- `async money(db, r)`, `delivery(db, r)`, `disputes(db, r)`, `top(db, r)`; `async report(db, r, now) -> dict`
- `GET /admin/analytics?from=&to=` (AdminUser) returns:
```
{range:{from,to}, signups:[{date,count}], kyc:{...}, orders_by_status:[{status,count}],
 money:{gmv,items_value,delivery_value,fees_collected,fees_refunded,fees_paid_out,commission,owed_to_couriers,
        fees_by_day:[{date,collected,paid_out}]},
 delivery:{rating,rating_count,mean_minutes,median_minutes,delivered}, disputes:{disputed,delivered},
 top:{institutions:{orders:[{id,name_en,name_bn,count}],signups:[…]}, districts:{orders:[…],signups:[…]}}}
```
Money values are 2-decimal strings (`"0.00"` when empty); rating is 2 decimals; minutes are whole (half up); empty averages are `null`.

- [ ] **Step 1: Failing tests** with hand-computed values. Tests that insert payment, payout or refund rows directly carry `@pytest.mark.ledger_tampered` with the comment "fixture rows have no ledger entries".
  - GMV: completed 100+60 and 200+0 in range, one refunded, one completed the day before → `gmv "360.00"`, items `"300.00"`, delivery `"60.00"`.
  - Fees: verified payment fee 60 (in range), submitted fee 70 (ignored); refund `buyer_amount 260, item_refund 200` approved → refunded `"60.00"`, pending refund ignored; courier payout 55 counted, seller payout ignored; `fees_by_day` matches.
  - Delivery: assigned→delivered 30, 40, 80 min → mean 50, median 40; an order re-assigned uses the last assignment; delivery reviews 5 and 4 → `4.5`, count 2; seller review ignored.
  - Disputes: 4 delivered in range, 1 with a `disputed` event → `{disputed:1, delivered:4}`; none delivered → `{0,0}`.
  - Tops: an upazila address counts under its district; at most 10, ties by name.
  - Unmarked end-to-end test: `money_flow.completed` with `delivery_commission_percent=10`, fee 60, today's range → collected `"60.00"`, commission `"6.00"`, owed `"54.00"`.
  - 403 for a normal user, 401 anonymous.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (commission = credits − debits on `PLATFORM_REVENUE` entries by transaction `created_at`; owed = courier payable balances). **Step 4:** Checkpoint.

### Task 6: Dashboard screen
**Files:** Create `frontend/src/pages/admin/Analytics.tsx`, `lib/range.ts` (+ test). Modify `AdminPages.tsx` (`AdminHome` renders it under the counts), `package.json` (`npm install recharts`), i18n, `vite.config.ts` only if the chart chunk lands in the offline precache (it must not).

**Interfaces:** `presetRange(days: 7|30|90|365, now: Date): { from: string; to: string }` (Dhaka dates).

- [ ] **Step 1:** Read the `dataviz` skill; validate any series colours with its script against both themes.
- [ ] **Step 2: Failing test:** `presetRange(7, new Date('2026-03-07T18:30:00Z'))` → `{from:'2026-03-02', to:'2026-03-08'}`.
- [ ] **Step 3:** Implement: preset and custom range kept in the URL; stat tiles each with its definition as help text; "no data" for `null` and for a 0 denominator; dispute rate as "n of m"; charts per spec §4, each with a table toggle, no animation under reduced motion, numbers through `num`/`taka`.
- [ ] **Step 4:** Checkpoint: test, tsc, i18n, build; confirm in the build output that no non-admin chunk contains Recharts.

## Stage 3: exports

### Task 7: Export service and endpoint
**Files:** Create `services/exports.py`, `routers/admin_exports.py`, `tests/test_exports.py`. Modify `requirements.txt` (add `openpyxl`, then install it), `schemas/api.py`, `main.py`.

**Interfaces:**
- `Column(header: str, kind: Literal["text","money","int","datetime"], mask: Literal["email","phone","hidden"] | None)`
- `mask_email("hamid@gmail.com") == "h•••@g•••"`; `mask_phone("+8801712345689") == "01•••••••89"`; hidden → `"hidden"`; empty stays empty
- `async build(db, dataset: str, r: Range, fmt: Literal["csv","xlsx"], unmask: bool) -> tuple[bytes, int]`
- `POST /admin/exports/{dataset}` body `ExportIn{format, date_from (alias "from"), date_to (alias "to"), totp_code: str | None, pattern ^\d{6}$}`; file `campushaat-{dataset}-{from}-{to}.{ext}`, `Cache-Control: no-store`
- Errors: `export_not_found` (404), `export_too_large` (400, `MAX_ROWS = 50_000`), `invalid_code` from `require_totp(db, admin, code, request, "admin.step_up_failed")`
- Audit `admin.export` with `dataset, format, start, end, rows, unmasked`

**Columns** (name → mask; datetime headers end ` (Asia/Dhaka)`):
- `orders`: order_no, created_at, status, fulfillment, item_payment_method, items_total, delivery_fee, buyer_id, buyer_name, seller_id, seller_name, courier_id, courier_name, drop_district, drop_address→hidden, delivered_at, completed_at
- `payments`: id, created_at, order_no, payer_id, payer_name, purpose, method, channel, status, amount, fee_amount, items_amount, trx_id, sender_number→phone, verified_at
- `payouts`: id, created_at, paid_at, payee_id, payee_name, payee_kind, amount, method, status, trx_id, receiver_number→phone
- `couriers` (users with a delivery profile): user_id, name, created_at, role_status, vehicle, available, completed_deliveries, rating, rating_count, rules_version, email→email, phone→phone, address→hidden, base_area→hidden, service_areas→hidden
- `users`: id, name, created_at, status, roles, profession, institution, email→email, phone→phone, last_login_at

- [ ] **Step 1: Failing tests**
  - per dataset and format: header equals the list above; read CSV with `csv` (`utf-8-sig`), XLSX with `openpyxl`.
  - `test_masked_by_default` (full email, phone, address absent from the bytes), `test_code_unmasks_once` (same code again → `invalid_code`, no file), `test_wrong_code_counts_to_lockout`.
  - `test_never_exports_secrets`: after KYC, unmasked users and couriers files contain no NID, date of birth, `$argon2`, TOTP secret or `kyc/` key.
  - `test_formula_and_text_cells`: name `=HYPERLINK("x")` → CSV cell starts with `'`; XLSX cell `data_type == "s"` and value unchanged; phone and TrxID cells are strings; money cell numeric with format `0.00`; datetime is Dhaka time.
  - `test_bangla_and_bom`: bytes start `b"\xef\xbb\xbf"`, rows end `\r\n`, a Bangla name round-trips.
  - `test_control_characters_do_not_break_xlsx` (Review Focus 2): name with `\x0b` exports with it removed.
  - `test_empty_range_has_header_only` (Review Focus 3).
  - `test_row_cap` (monkeypatch `MAX_ROWS = 1`), `test_audit_row`, `test_refused_for_users`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Move `payouts._cell` to `exports.safe_cell` and import it back so there is one rule. Count first, then query with joins (no per-row queries). openpyxl `write_only=True`; strip `openpyxl.cell.cell.ILLEGAL_CHARACTERS_RE`; set string cells' `data_type = "s"`. **Step 4:** Checkpoint, including `test_payout_csv.py`.

### Task 8: Exports screen
**Files:** Create `pages/admin/Exports.tsx`. Modify `App.tsx`, `layouts/index.tsx`, i18n.
- [ ] **Step 1:** Route `/admin/exports`, nav "Exports" (not "Reports"): dataset, format, range (reuse Task 6 range control), checkbox "include contact details and addresses" that reveals the code field. Post with `responseType: 'blob'`; read the error code out of a blob error response (add `blobErrorMessage(err, t)` to `lib/api.ts` with a vitest for it: a blob `{"detail":{"code":"invalid_code"}}` yields that code). Clear the code after each attempt.
- [ ] **Step 2:** Checkpoint: test, tsc, i18n, build.

## Stage 4: moderation

### Task 9: Sanctions, strikes and suspension
**Files:** Create `models/moderation.py`, `alembic/versions/0011_moderation.py`, `services/moderation.py`, `routers/admin_moderation.py`, `tests/test_sanctions.py`. Modify `models/__init__.py`, `models/enums.py`, `models/user.py`, `core/config.py` (`strike_limit=3`, `strike_expiry_days=90`), `services/scheduled.py`, `routers/admin.py` (block/unblock set or clear the source), `services/templates.py` (emails `account_suspended`, `account_restored`, bn and en), `schemas/api.py`, i18n.

**Interfaces (produces):**
- Enums `SanctionKind{warning,strike}`, `AppealStatus{pending,accepted,denied}`, `SuspensionSource{strikes,admin}`; `User.suspension_source: SuspensionSource | None`
- `Sanction(user_id, kind, reason, report_id?, issued_by, expires_at?, revoked_at?, revoked_by?, revoke_reason?, created_at)`; `Appeal(sanction_id unique, user_id, body, status, decided_by?, decided_at?, decision_note?, created_at)`. Migration creates both.
- `async active_strikes(db, user_id) -> int`
- `async issue(db, admin, user_id, kind, reason, *, report_id=None, confirm_suspension=False, request, bg) -> Sanction`
- `async revoke(db, admin, sanction_id, reason, *, request, bg) -> Sanction`
- `async reconcile(db, user, bg) -> None`; `async sweep(db, bg) -> int`; `async standing(db, user_id) -> dict` = `{active_strikes, limit, suspended, sanctions:[{id,kind,reason,created_at,expires_at,revoked_at,active,appeal:{status,body,decision_note}|null}]}`
- `async open_orders(db, user_id) -> list[{order_id,order_no,status,role}]` (non-terminal, as buyer, seller or courier)
- Routes: `GET /admin/users/{id}/standing` (standing + `open_orders`), `POST /admin/users/{id}/sanctions` `{kind, reason 3..500, report_id?, confirm_suspension}`, `POST /admin/sanctions/{id}/revoke` `{reason}`
- Errors: `cannot_sanction_self`, `cannot_sanction_admin`, `suspension_needs_confirmation` (409, nothing stored), `sanction_not_found`, `sanction_not_active`
- Audit `admin.sanction_issued`, `admin.sanction_revoked`, `account.suspended_by_strikes`, `account.suspension_lifted`; notifications `warning_issued`, `strike_issued`, `suspension_lifted`
- Scheduler job `Job("expire_strikes", expire_strikes, 600)`; it commits, then `await bg()` to send mail.

- [ ] **Step 1: Failing tests**
  - warnings never suspend (5 warnings); two strikes leave `active`; third without confirm → 409 and still 2 strikes; with confirm → `suspended`, source `strikes`, old token gets `account_suspended`, one email.
  - strikes aged past 90 days (set `expires_at` in the past) + `sweep` → restored to `active` with approved NID, `closed` if latest NID rejected, else `pending_kyc` with unchanged deadline; second sweep changes nothing.
  - revoking one of three lifts at once.
  - `blocked` and `closed` accounts keep status when struck three times.
  - manual suspend over a strike suspension then expiry → still `suspended` (Review Focus 4).
  - self, other admin, unknown id, non-admin caller refused.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; `issue` and `revoke` take `lock_user` first so two admins cannot race past the limit; suspension calls `revoke_all(db, id, "strikes")`.
- [ ] **Step 4:** Checkpoint; `alembic upgrade head`, `downgrade 0010`, `upgrade head` on a **throwaway** PostgreSQL (never `campushaat-db-1`).

### Task 10: Appeals and the appeal token
**Files:** Create `services/appeals.py`, `routers/moderation.py`, `tests/test_appeals.py`. Modify `routers/auth.py`, `services/accounts.py`, `routers/admin_moderation.py`, `core/deps.py`, `schemas/api.py`, `main.py`, i18n.

**Interfaces:**
- `check_account_open(user, *, allow_strike_suspended: bool = False)`; only `login` and `login_totp` pass `True`
- `login_totp` returns `TokenOut | AppealRequired{next:"appeal", appeal_token}`; for strike-suspended users no session row, no cookie; audit `auth.appeal_access`; token `create_jwt(id, "appeal", 15)`
- `AppealUser` dependency: valid `appeal` token **and** the user is still suspended by strikes, else 401 `invalid_appeal_token`
- `async submit(db, user, sanction_id, body) -> Appeal`; errors `sanction_not_found` (also someone else's), `appeal_not_allowed` (warning, revoked, expired), `appeal_exists` (409)
- `async decide(db, admin, appeal_id, accept: bool, note: str | None, *, request, bg) -> Appeal`; errors `appeal_not_found`, `appeal_not_pending`, `note_required` (deny without ≥3 characters); accept calls `moderation.revoke`
- Routes: `GET /me/standing`, `POST /me/sanctions/{id}/appeal` (CurrentUser); `GET /appeal/standing`, `POST /appeal/sanctions/{id}` (AppealUser, rate limited 10 per hour); `GET /admin/appeals?status=` paged, oldest first, with user name and sanction; `POST /admin/appeals/{id}/decide` `{accept, note?}`. Notification `appeal_decided`.

- [ ] **Step 1: Failing tests**
  - strike-suspended login returns `next == "appeal"`, no cookie; the token reads standing and appeals; it gets 401 on `/me`, `/orders`, `/auth/refresh`, the WebSocket.
  - manual suspension and block: login refused exactly as before; password reset, recovery and TOTP re-enrol behaviour unchanged.
  - an access token or MFA token is refused on `/appeal/*`.
  - user B gets 404 appealing A's strike (both routes).
  - second appeal 409; text of 9 and 2001 characters 422.
  - strike expired after login → `appeal_not_allowed` or `invalid_appeal_token` if the account was restored, and no appeal row (Review Focus 5).
  - accept → strike revoked, account restored; deny needs a note; deciding twice refused.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Checkpoint with `test_auth_flow.py`, `test_sessions.py`, `test_recovery.py`, `test_security_audit.py`.

### Task 11: Close the two holes
**Files:** Modify `services/listing_images.py` (`archive_listing`), `services/search.py`, `routers/listings.py`, `services/order_service.py` (create), `services/saved_items.py`. Test: `tests/test_takedown_holes.py`.

**Interfaces:** `search.seller_open() -> ColumnElement[bool]` (seller status not in suspended, blocked, closed), used by search, single listing, cart add and wishlist display.

- [ ] **Step 1: Failing tests**
  - `removed` listing: seller `DELETE` → `listing_unavailable`, then `PATCH status=active` still refused.
  - for each of suspended, blocked, closed seller: not in search, `GET` 404, order → `listing_unavailable`, cart add refused; visible again once the seller is active.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Checkpoint with search, saved-items and order tests.

### Task 12: Takedown, restore, bulk reports
**Files:** Modify `services/moderation.py`, `routers/admin_moderation.py`, `routers/admin.py` (report list adds subject), `schemas/api.py`, i18n. Test: `tests/test_moderation_actions.py`.

**Interfaces:**
- `async report_subject(db, report) -> UUID | None`: user → target; listing → seller; posting → poster; message → sender; shop → owner; order → the buyer or seller who is not the reporter; delivery → the order's courier (or the target if it is a courier's user id)
- `ReportOut` for admins gains `subject_id: UUID | None`, `subject_name: str | None`
- `async takedown(db, admin, listing_id, reason, *, strike: bool, report_id=None, confirm_suspension=False, request, bg)`; `async restore(db, admin, listing_id, request)` → `active`, or `sold` when quantity is 0
- Routes: `GET /admin/listings?status=&q=` (paged), `POST /admin/listings/{id}/takedown` `{reason, strike, report_id?, confirm_suspension}`, `POST /admin/listings/{id}/restore`, `POST /admin/reports/bulk` `{ids (1..100, unique), status: investigating|resolved|dismissed, admin_note?}` → `{updated}`
- Errors `listing_not_found`, `listing_already_removed`, `listing_not_removed`, `report_not_found`; audit `admin.listing_takedown`, `admin.listing_restored`, one `admin.report_resolve` per report; notifications `listing_removed`, `listing_restored`

- [ ] **Step 1: Failing tests:** takedown hides and notifies; with strike adds one strike atomically (if confirmation is needed, the listing is **not** removed either); restore both outcomes; bulk with one unknown id → 404 and nothing changed; 101 ids → 422; subject resolution for each target type; accepted appeal leaves the listing removed; non-admin refused on all four.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Checkpoint.

### Task 13: Moderation screens
**Files:** Create `pages/admin/Moderation.tsx` (move `AdminReports` there; add listings, appeals, user standing dialog), `pages/user/StandingPage.tsx`, `pages/auth/AppealPage.tsx`, `components/Standing.tsx` (shared strike list + appeal form). Modify `AuthPages.tsx`, `App.tsx`, `layouts/index.tsx`, `SecurityPage.tsx` (link to standing), `lib/notificationLink.ts` (+ test), i18n.

- [ ] **Step 1: Failing test** in `notificationLink.test.ts`: `strike_issued`, `warning_issued`, `appeal_decided` → `/app/standing`; `listing_removed` → the seller's listings screen.
- [ ] **Step 2:** Implement: reports with row selection, bulk bar and per-row warn / strike / take down; `/admin/listings` with restore; `/admin/appeals`; standing dialog opened from users and reports; the confirmation step shows `open_orders` before a suspending strike. `/app/standing`. `/appeal` receives the token in router state only (never storage or URL); reload returns to login.
- [ ] **Step 3:** Checkpoint: test, tsc, i18n, build.

## Stage 5: couriers

### Task 14: Courier management and the rating fix (backend)
**Files:** Create `services/couriers.py`, `routers/admin_couriers.py`, `tests/test_couriers.py`. Modify `routers/social.py` (`create_review`), `alembic/versions/0012_courier_ratings.py` (new, data only), `routers/orders.py`, `routers/kyc.py` (re-apply), `schemas/api.py`, i18n.

**Rating fix:** today a delivery review writes the courier average into `User.rating_as_seller` and never writes `DeliveryProfile.rating`. A courier review must update `DeliveryProfile.rating` / `rating_count` only; the offer list shows that. Migration `0012` recomputes both ratings (and counts) from `reviews`; `0011` may already be applied by then, so it is not edited.

**Interfaces:**
- `async coverage(db, r) -> list[{district_id,name_en,name_bn,couriers,available,orders}]` (service areas rolled up with `geo.district_map`; one courier counts once per district; orders = delivery orders created in range by drop district)
- `async performance(db, r, *, q, behind, status, page) -> (rows, total)`; row = `{user_id,name,role_status,available,vehicle,offers,selected,delivered,mean_minutes,rating,rating_count,disputes,cancelled_after_assignment,rules_ack,rules_active,behind}`
- `async suspend(db, admin, user_id, reason, request)`, `async reinstate(db, admin, user_id, request)`
- Routes: `GET /admin/couriers/coverage?from=&to=&uncovered=`, `GET /admin/couriers` (paged), `POST /admin/couriers/{user_id}/suspend`, `POST /admin/couriers/{user_id}/reinstate`; views audited `admin.couriers_viewed`, actions `admin.courier_suspended`, `admin.courier_reinstated`; errors `courier_not_found`, `courier_not_approved`, `courier_not_suspended`

- [ ] **Step 1: Failing tests:** seller rating unchanged by a delivery review and courier rating updated; coverage with two upazilas of one district counts 1; `uncovered` returns only districts with orders and no courier; performance numbers from factory rows; suspend → role `suspended`, open offers `withdrawn`, order awaiting the fee back to `awaiting_courier_selection`, new offer 403, an already assigned order can still reach `delivered`, applying again refused; reinstate restores; non-admin refused; courier areas appear in no non-admin response.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; order moves go through `order_service` / `order_state`. If an assigned order's courier steps require the approved role, replace that dependency with an assigned-courier check and test that a stranger is still refused.
- [ ] **Step 4:** Checkpoint, including the migration backfill on a throwaway PostgreSQL with one courier who also sells.

### Task 15: Couriers screen
**Files:** Create `pages/admin/Couriers.tsx`. Modify `App.tsx`, `layouts/index.tsx`, `AdminShortcuts.tsx` labels, i18n.
- [ ] **Step 1:** `/admin/couriers`: coverage table with a token-coloured bar, "uncovered only" toggle; performance table with "behind on rules" filter, suspend (`ReasonModal`) and reinstate.
- [ ] **Step 2:** Checkpoint: test, tsc, i18n, build.

## Stage 6

### Task 16: Docs and final verification
**Files:** `docs/03-WORKFLOWS.md` (moderation, appeal, courier suspension, any order transition now used), `04-FEATURES.md`, `05-DATA-MODEL.md`, `06-SECURITY.md` (appeal token, exports, step-up), `08-FILE-STRUCTURE.md`, `09-ROADMAP-AND-OPEN-DECISIONS.md` (status; known gaps: orders stuck after suspension, existing payout and user screens unmasked, no geographic map, caps), `10-IDENTITY-THREAT-MODEL.md` (appeal token), `e2e/tests/i-admin.spec.ts` (one flow: export download, strike to suspension, appeal, accept).
- [ ] **Step 1:** Run the `campushaat-security-review` skill over the whole change; fix what it finds.
- [ ] **Step 2:** `make lint`, backend suite on SQLite and `make test-pg`, `npm test`, `npm run build`, `make e2e`; record the output.
- [ ] **Step 3:** Browser check of every new screen at 360 px, both languages, both themes, reduced motion; open one CSV and one XLSX in Excel if available, otherwise report it as not done.
