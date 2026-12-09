# Admin console, part 1 (security) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A stolen or unattended admin session can do little damage, and a test proves no one else reaches `/admin/*`.

**Architecture:** All server checks hang off the existing `AdminUser` dependency, `load_session_user` and `issue_session`,
so every admin route gets them without being edited one by one. Step-up reuses `require_totp`. The browser side is one
lazy idle watcher and one step-up dialog on top of the existing `useAct`.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, pytest; React 19, TanStack Query, vitest; nginx.

**Spec:** `docs/superpowers/specs/2026-12-09-admin-console-design.md`, section 1. Parts 2 to 7 get their own plans.

## Global Constraints
- Defaults, verbatim: idle sign-out 15 minutes (warning 1 minute before); `ADMIN_SESSION_HOURS` 12;
  `ADMIN_PAYOUT_STEPUP_AMOUNT` ৳5,000; `ADMIN_IP_ALLOWLIST` empty = off.
- Money is `Decimal`. Errors are `AppError` with a stable `code`; each new code has `errors.<code>` in bn and en.
- Never log PII, codes or wallet numbers. No new dependency. No migration is needed in this part.
- First-load JS stays under 250 kB gz (0.3 kB free): new strings go in `i18n/audit.{bn,en}.json`, new UI in lazy chunks.
- Backend commands run in `backend/` with `.venv/Scripts/python -m pytest`. Frontend tests run from PowerShell after
  `Set-Location -LiteralPath 'D:\Git\CampusHaat\frontend'`.
- Every commit message ends with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (use the running model).

## Review Focus
1. A large payout retried after entering the code (same `Idempotency-Key`) is recorded exactly once. → Task 5
2. A laptop that slept past 15 minutes signs the admin out on wake, not after another countdown. → Task 7
3. Activity in one admin tab keeps the other tab signed in. → Task 7
4. An allowed IPv4 admin arriving as `::ffff:a.b.c.d` is not locked out. → Task 2
5. Wrong codes count toward the shared lockout and change nothing. → Task 4

---

### Task 1: Every admin route refuses non-admins

**Files:** Create `backend/tests/test_admin_security.py`; modify `backend/app/api/routers/admin.py` (the doubled
`@router.get("/audit-logs")`).

**Interfaces:** Produces `admin_routes() -> list[tuple[str, str]]` (method, path under `/api/v1`) in the test file.

- [ ] **Step 1: Tests.** `admin_routes()` walks `app.routes` for `APIRoute`s whose path starts `/api/v1/admin`,
  filling `{which}` with `front`, `{index}` with `0`, other params with `uuid4()`.
  - `test_admin_routes_are_registered_once`: `len(admin_routes_unfilled) == len(set(admin_routes_unfilled))`.
  - `test_no_one_but_an_admin_gets_in`: `make_admin` is **not** needed; register one `user`, `delivery`, `shop` account.
    For every route: no token → 401; each of the three tokens → 403 with `detail.code == "account_type_forbidden"`.
    Assert `len(routes) > 60`. Collect failures and assert the list is empty, so one run names every hole.
- [ ] **Step 2:** `.venv/Scripts/python -m pytest -q tests/test_admin_security.py`. Expected: the registered-once test
  FAILS. If the matrix fails for any route, fix that route's dependency in this task.
- [ ] **Step 3:** Delete the extra decorator.
- [ ] **Step 4:** Rerun. Expected: PASS.
- [ ] **Step 5:** Commit `test(admin): every admin route refuses guests and other account types`.

### Task 2: IP allow-list and rate limits on `AdminUser`

**Files:** Modify `backend/app/core/config.py`, `backend/app/core/net.py`, `backend/app/core/deps.py`,
`backend/app/services/accounts.py` (`issue_session`), `backend/app/api/routers/admin.py` (exports), `.env.example`,
`frontend/src/i18n/audit.{bn,en}.json`. Test `backend/tests/test_admin_security.py`.

**Interfaces:** Produces in `net.py` `ip_in(ip: str, cidrs: list[str]) -> bool`; in `deps.py`
`check_admin_ip(request: Request) -> None` (raises `forbidden("admin_ip_not_allowed")`), and `AdminUser` as
`Depends(admin_user)`, where `admin_user` depends on `require_account_type(AccountType.ADMIN)` and then applies both checks.

Settings: `admin_ip_allowlist: list[str] = []` (validator rejects a bad CIDR at startup),
`admin_requests_per_minute: int = 240`, `admin_exports_per_hour: int = 20`.

- [ ] **Step 1: Tests** (use the `settings` fixture).
  - `ip_in("::ffff:10.1.2.3", ["10.0.0.0/8"]) is True`; `ip_in("11.0.0.1", ["10.0.0.0/8"]) is False`;
    `ip_in("unknown", ["10.0.0.0/8"]) is False`.
  - With `admin_ip_allowlist=["10.0.0.0/8"]`: `GET /admin/stats` and `GET /admin/dashboard` → 403
    `admin_ip_not_allowed`; admin TOTP sign-in → 403, same code; admin refresh → 403; a `user` account signs in fine;
    a wrong admin password still answers as before (the list is not revealed before both factors).
  - With the list empty: all succeed.
  - With `rate_limit_enabled=True, admin_requests_per_minute=3`: 4th `GET /admin/stats` → 429 `rate_limited`.
  - With `admin_exports_per_hour=1`: second `GET /admin/payouts/due.csv` → 429; same for `/admin/reconciliation.csv`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `ip_in` unwraps `ipv4_mapped`. `issue_session` calls `check_admin_ip` first thing when
  `user.is_admin`. Limits use `check_limit("admin", user.id.hex, …, 60)` and
  `check_limit("admin_export", user.id.hex, …, 3600)` (the latter in the two CSV routes).
- [ ] **Step 4:** Run the file and `tests/test_sessions.py tests/test_dashboards.py`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): optional IP allow-list and rate limits for admin accounts`.

### Task 3: Admin sessions end

**Files:** Modify `backend/app/core/config.py`, `backend/app/core/deps.py` (`load_session_user`,
`session_still_valid`), `backend/app/api/routers/auth.py` (`refresh`), `.env.example`. Test `test_admin_security.py`.

**Interfaces:** Produces `admin_session_expired(session_created_at: datetime) -> bool` in `deps.py`.
Settings: `admin_session_hours: int = 12`, `admin_idle_minutes: int = 15`.

- [ ] **Step 1: Tests** (age rows directly with `SessionLocal`).
  - `created_at` 12 h 1 min ago: request → 401 `session_expired`; refresh → 401 `session_expired`;
    `session_still_valid` → False. At 11 h 59 min all pass.
  - Admin refresh when `last_seen_at` is older than `access_token_minutes + admin_idle_minutes` (31 min) → 401
    `session_expired` and the session is revoked; at 29 min it succeeds.
  - A `user` session aged 13 h and 31 min idle still works for both.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. In `refresh`, revoke with reason `"admin_idle"` / `"admin_expired"` and commit before
  raising (as the reuse branch does).
- [ ] **Step 4:** Run with `tests/test_sessions.py tests/test_realtime.py`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): admin sessions expire after 12 h, or when unused`.

### Task 4: A code is needed to act on an admin

**Files:** Modify `backend/app/services/accounts.py`, `backend/app/schemas/api.py`,
`backend/app/api/routers/admin.py` (block, unblock, reopen, recovery approve), `i18n/audit.{bn,en}.json`.
Test `test_admin_security.py`.

**Interfaces:** Produces
`async def step_up_if_admin_target(db, actor: User, target: User, code: str | None, request: Request) -> None`
(no-op for a non-admin target; no code → `forbidden("step_up_required")`; else `require_totp(..., "admin.step_up_failed")`),
schema `StepUpIn(totp_code: str | None = Field(default=None, min_length=6, max_length=8))`; `BlockIn` gains the same
field. `unblock`, `reopen` and recovery `approve` take `body: StepUpIn | None = None`.

- [ ] **Step 1: Tests** with two admins `a`, `b`.
  - `a` blocks `b` without code → 403 `step_up_required`, `b` still active. Wrong code → 403 `invalid_code`,
    `b` still active, `a.failed_logins == 1`, audit row `admin.step_up_failed`. Right code → `blocked`.
  - Same three-way check, in short form, for unblock, reopen (set `b` closed) and recovery approve of `b`.
  - Blocking a `user` account needs no code.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; call the helper after the target is loaded and before anything changes.
- [ ] **Step 4:** Run with `tests/test_recovery.py tests/test_security_audit.py`. Expected: PASS.
- [ ] **Step 5:** Commit `fix(admin): acting on an admin account needs the authenticator`.

### Task 5: A code is needed for large payouts

**Files:** Modify `backend/app/core/config.py`, `backend/app/services/payouts.py` (`record_payout`),
`backend/app/schemas/api.py` (`PayoutRecordIn.totp_code`), `backend/app/api/routers/admin.py`, `.env.example`.
Test `test_admin_security.py` (setup from `tests/money_flow.py`).

**Interfaces:** `record_payout(db, admin, payee_id, kind, amount, trx_id, *, stepped_up: bool = False)`.
Setting `admin_payout_stepup_amount: Decimal = Decimal("5000")`.

Order matters. The router verifies a supplied code **before** `idem.begin` (a failed code commits) and hashes
`body.model_dump(exclude={"totp_code"})`. The threshold is checked inside `record_payout` **after** the ledger account
lock, so two payouts racing cannot both slip under it; raising there rolls the idempotency record back.

- [ ] **Step 1: Tests** with `admin_payout_stepup_amount=Decimal("100")`, `payout_minimum=Decimal("50")`.
  - Balance 180: pay 60 → 201 without code; pay 60 more → 403 `step_up_required` (60 + 60 ≥ 100), balance unchanged.
  - Same key and body plus a right code → 201; sending it again (new code, same key) returns the same payout id and
    there are exactly two payouts in total.
  - Wrong code → 403 `invalid_code`, no payout.
  - A payout older than 24 h does not count toward the sum.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement: sum of this payee's `PAID` payouts with `paid_at >= utcnow() - timedelta(hours=24)`, plus
  `amount`, `>=` threshold and not `stepped_up` → `forbidden("step_up_required")`.
- [ ] **Step 4:** Run with `tests/test_money.py tests/test_delivery_account.py`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): large payouts need the authenticator`.

### Task 6: Web: ask for the code

**Files:** Create `frontend/src/pages/admin/StepUpModal.tsx`, `StepUpModal.test.tsx`; modify `shared.tsx` (`useAct`),
`AdminPages.tsx` (AdminPayouts, AdminUsers, AdminRecovery), `i18n/audit.{bn,en}.json`.

**Interfaces:** `useAct()` variables become `{ path: string; body?: object; money?: boolean; done?: () => void }`;
it also returns `stepUp: { open: boolean; submit(code: string): void; cancel(): void }`.
`<StepUpModal act={act} />` renders it with `OtpInput`.

- [ ] **Step 1: Tests** (msw): first POST answers 403 `step_up_required`; a dialog opens and no error alert shows;
  entering six digits and confirming re-sends the same path and `Idempotency-Key` with `totp_code`; success runs `done`
  once and closes. `invalid_code` keeps the dialog open with the error. Cancel sends nothing more.
- [ ] **Step 2:** `npx vitest run src/pages/admin/StepUpModal.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement; clear the typed code after each attempt; never put it in a query key or storage.
- [ ] **Step 4:** Run all `src/pages/admin` tests and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): ask for the authenticator code when an action needs it`.

### Task 7: Web: idle sign-out

**Files:** Create `frontend/src/features/admin/idle.ts`, `idle.test.ts`, `IdleGuard.tsx`; modify
`frontend/src/layouts/app/AppShell.tsx` (lazy, `type === 'admin'`, beside `Shortcuts`), `i18n/audit.{bn,en}.json`.

**Interfaces:** `idle.ts`: `IDLE_MS = 15 * 60_000`, `WARN_MS = 60_000`, `touch(now: number): void`,
`idleState(now: number): 'active' | 'warn' | 'expired'`. Time of last input is kept in `localStorage['ch-admin-active']`
(shared by tabs; a timestamp, no personal data); it falls back to memory if storage throws.

- [ ] **Step 1: Tests** with fake timers: `active` at 13:59, `warn` at 14:00, `expired` at 15:00; a clock jump of 2 h
  gives `expired` at once; `touch` written by "another tab" (set the storage key) turns `warn` back to `active`.
  `IdleGuard`: expired calls `doLogout` once; on mount with a stale stored time it logs out without waiting; an `api`
  response alone does not touch; `pointerdown` / `keydown` do. A fresh sign-in resets the stored time.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement: check every 5 s and on `visibilitychange`; listen for `pointerdown`, `keydown`,
  `pointermove`, `touchstart`, `wheel` (throttled to one write per 5 s). Warning is a `Modal` with "Stay signed in".
  Call `touch(Date.now())` in the admin login success path so an old value never signs a new sign-in out.
- [ ] **Step 4:** Run, then `npm run build; npm run budget`. Expected: PASS, main JS < 250 kB gz.
- [ ] **Step 5:** Commit `feat(admin): sign out after 15 idle minutes`.

### Task 8: Export the audit log

**Files:** Create `backend/app/core/csvsafe.py`; modify `services/payouts.py` (use it), `api/routers/admin.py`,
`frontend/src/pages/admin/AuditLog.tsx`, `i18n/audit.{bn,en}.json`. Test `test_admin_security.py`.

**Interfaces:** `csvsafe.cell(v: object) -> str` (the current `payouts._cell`).
`GET /admin/audit-logs.csv` with the same filters as `/admin/audit-logs`, at most 10,000 newest rows, columns
`at,actor_id,action,target,ip,meta`, `Cache-Control: no-store`, counts against `admin_exports_per_hour`, and writes
`admin.audit_export` with the row count.

- [ ] **Step 1: Tests:** filter by `action` yields only those rows; a meta reason starting `=` is prefixed `'`; the
  export is audited; a PUT / PATCH / DELETE route under `/admin/audit-logs` does not exist.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement one filter function used by both routes; add the "Export CSV" button (blob download, as
  `AdminPayouts` does).
- [ ] **Step 4:** Run with `tests/test_payout_csv.py`, then `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(admin): export the filtered audit log`.

### Task 9: HSTS, docs and the whole check

**Files:** Modify `frontend/nginx.conf`, `docs/06-SECURITY.md`, `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`.

- [ ] **Step 1:** Add `Strict-Transport-Security "max-age=63072000; includeSubDomains" always` to the server block and
  repeat it in `location /assets/`. Check: `docker run --rm -v "$PWD/frontend/nginx.conf:/etc/nginx/conf.d/default.conf:ro" --add-host api:127.0.0.1 nginx:alpine nginx -t`
  (`MSYS_NO_PATHCONV=1` in Git Bash). Expected: `syntax is ok`.
- [ ] **Step 2:** Document in `06-SECURITY.md`: step-up list, idle and session limits, allow-list, rate limits, export.
  In `09`, mark "step-up for actions on admins" done and record the three 2026-12-09 decisions (no second approver yet,
  strikes recorded only, appeals after password and code).
- [ ] **Step 3:** `make lint test build` (backend suite in the background, about 14 min). Expected: all pass; paste output.
- [ ] **Step 4:** Commit `docs(security): admin hardening; HSTS on the web server`.
