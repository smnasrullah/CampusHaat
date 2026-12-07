# Bootstrap report (Phase 0) — 27 November 2026

## Summary

- The project runs locally. Migrate, seed, tests, lint, typecheck and build all pass.
- The click-through **register → TOTP → submit NID → admin login → approve** completes, followed by delivery and shop applications, their approval, and delivery rules. It needs manual recovery when bug **F1** hits.
- No application code was changed. One local file was added (`docker-compose.override.yml`), and `.env` was created.
- Most urgent: **F1** (API replies before it commits) and **F3** (profile save erases data).
- **Still to do by the owner:** the real first admin has not been created (see "First admin").

## Environment used

| Item | Used | Note |
|---|---|---|
| OS | Windows 11 | |
| Python | 3.12.10 in `backend/.venv` | the machine default is 3.15 |
| Node / npm | 24.21.0 / 11.19.0 | the brief and CI say Node 22 |
| PostgreSQL | 16-alpine (Docker) | |
| API | http://localhost:8000 | |
| Web | http://localhost:5174 | 5173 was held by another project's container, so Vite moved |
| FastAPI / SQLAlchemy | 0.165.0 / 2.1.9 | `requirements.txt` pins no versions |

## What worked

### Migrate and seed (real `campushaat` database)

`alembic upgrade head` succeeded; `alembic check` reported "No new upgrade operations detected". A second seed run added nothing.

| Reference data | Count |
|---|---|
| Areas | 72 (8 divisions, 64 districts) |
| Institutions | 284 (public 60, private 108, international 2, special 2, medical 112) |
| Categories | 21 (2 top, 19 child) |
| Users | 0 |

### `make test lint build` (exit 0)

Run with `backend/.venv/Scripts` on `PATH`.

```
cd backend && pytest -q
..............................................                           [100%]
46 passed in 98.98s (0:01:38)
cd backend && ruff check . && cd ../frontend && npx tsc --noEmit
All checks passed!
cd frontend && npm run build
> tsc --noEmit && vite build
vite v8.4.0 building client environment for production...
✓ 2750 modules transformed.
dist/index.html                          0.95 kB │ gzip:   0.58 kB
dist/assets/index-DSjzhHqO.css          53.26 kB │ gzip:   8.18 kB
dist/assets/ShopPages-D9yencMx.js        2.01 kB │ gzip:   0.78 kB
dist/assets/DeliveryPages-nhXQp1qy.js    7.61 kB │ gzip:   2.27 kB
dist/assets/AdminPages-CKtxPAZY.js      16.56 kB │ gzip:   3.83 kB
dist/assets/index-UUHeatp5.js          755.11 kB │ gzip: 238.92 kB
(!) Some chunks are larger than 500 kB after minification.
✓ built in 2.83s
```
(Font files omitted from the listing.) `npm install` reported 0 vulnerabilities.

### Click-through

Run against a throwaway database, `campushaat_e2e`, so that no test accounts entered the real one ("no demo data" rule). That database and its test NID images were deleted afterwards. TOTP codes were computed with `pyotp`. Browser: headless Chromium via Python Playwright in a temporary environment (no project dependency added).

| Step | Result |
|---|---|
| First visit language | Bangla |
| Register (2 users), scan TOTP, 8 backup codes | pass; 1 of the 2 was bounced to login (F1) |
| Submit NID with front, back, selfie | pass |
| `create_admin`, first login, TOTP, forced password change | pass, then F2 |
| Admin opens NID (3 images load), approves both | pass |
| Apply as delivery partner and as shop; admin approves | pass |
| Admin publishes delivery rules; courier acknowledges | pass |
| Switch workspace to delivery / shop | pass |
| Admin full page reload restores the session | pass |

Browser errors seen: `401 POST /auth/refresh` on first load when signed out (expected, but shows in the console) and the `403 GET /me` of F1. No uncaught page errors.

## What broke during setup

| # | Problem | What was done |
|---|---|---|
| S1 | `db` in `docker-compose.yml` publishes no port, so host-run `make migrate/seed/api` cannot reach it. | Added `docker-compose.override.yml` (binds `127.0.0.1:5432`). It also gives the Compose `api` service a `db` host URL, because `.env` now says `localhost`. Production should run with `-f docker-compose.yml` only. The full Compose stack (`up --build`) was **not** tested. |
| S2 | `make install` fails on Windows: `.venv/bin/activate: No such file or directory` (reproduced in a scratch copy). | Created the venv with `py -3.12 -m venv .venv`, then `pip install` and `npm install` by hand. Makefile unchanged. |
| S3 | Other `make` targets call bare `alembic`, `pytest`, `ruff`, `uvicorn`. | Put `backend/.venv/Scripts` on `PATH`. |
| S4 | `.env.example` points `DATABASE_URL` at host `db`, which only works inside Compose. | Used `localhost` in `.env`. |
| S5 | Port 5173 taken by `agentpulse-frontend-1`. | Left it running; used 5174. `CORS_ORIGINS` still lists 5173; the Vite proxy path worked regardless. |
| S6 | `npm test` exits 1: no test files. It is not part of `make test`, so the frontend has no tests. | Listed only. |

## First admin (real database)

Not created: it needs your email and Bangladeshi mobile number. Set `ADMIN_EMAIL` and `ADMIN_PHONE` in `.env`, leave `ADMIN_PASSWORD` empty, then in Git Bash from the repo root:

```bash
export PATH="$PWD/backend/.venv/Scripts:$PATH"
make admin
```

**Save the password it prints. It is shown once.** Expect F2 on first login. Also replace the placeholder `ADMIN_PAYMENT_NUMBERS` in `.env` before testing fee payment.

## Bugs (listed, not fixed)

Screenshot paths are relative to `docs/`.

### Functional

| ID | Severity | Bug | Evidence |
|---|---|---|---|
| F1 | **Critical** | **API sends the response before committing.** `get_db` ([db.py](../backend/app/core/db.py)) commits after `yield`; in the installed FastAPI that runs after the response is sent. After `/auth/totp/confirm`, an immediate `GET /me` returned `403 totp_setup_required` in **7 of 7** direct HTTP trials (200 after 0.5 s). In the browser, "I saved my codes" then lands on `/login`; it hit 2 of 3 registrations across two runs. Implications beyond sign-up (inferred, not reproduced): other read-after-write requests can see stale data, and a failed commit would still be reported as success, including on money routes. Tests miss it because the in-process test client waits for the whole cycle. Likely fix: `Depends(get_db, scope="function")`, plus pinned dependencies. | `bootstrap-screenshots/user/bug-register-bounced-to-login-01710000002.png` |
| F2 | High | After the forced password change, the redirect is `/login?next=%2Fchange-password`; logging in again shows the **change-password page again** although the password was already changed. | click-through log; page: `bootstrap-screenshots/admin/change-password-en-light-1280.png` |
| F3 | High | **Saving the profile erases bio and skills.** The form starts empty (`/me` does not return them) and sends `bio: null, skills: []`. Reproduced: stored `keep me / ["python"]`, pressed Save without editing, both empty. | database check |
| F4 | Medium | The "NID is not verified yet — Verify now" banner stays after the NID is submitted and waiting for review. | `bootstrap-screenshots/user/kyc-submitted-en-light-1280.png` |

### Layout (360 px / 390 px)

| ID | Severity | Bug | Screenshot |
|---|---|---|---|
| L1 | High | Admin bottom bar shows only 5 of 11 pages. Orders, Users, Reports, Rules, Audit log and Create admin have **no navigation on phones**. | `bootstrap-screenshots/admin/dashboard-en-light-390.png` |
| L2 | High | Headers overflow, pushing controls off screen. Signed out: 13–70 px ("Sign up" wraps; menu button off screen, confirmed with mobile emulation at 360 px). | `bootstrap-screenshots/public/home-mobile-emulation-bn-360.png` |
| L3 | High | Delivery and shop headers overflow by 79–164 px; logout is cut off and the page scrolls sideways. | `bootstrap-screenshots/delivery/dashboard-en-light-390.png`, `bootstrap-screenshots/shop/dashboard-en-light-390.png` |
| L4 | High | User pages for an account with an extra role overflow by 125–210 px (workspace selector). With one role, still 16–47 px. | `bootstrap-screenshots/user/orders-en-light-390.png` |
| L5 | High | Admin tables hide the action buttons (View / Approve / Reject / Block) off to the right with no scroll hint (NID queue, Applications, Users). | `bootstrap-screenshots/admin/applications-pending-en-light-390.png`, `bootstrap-screenshots/admin/kyc-queue-en-light-390.png`, `bootstrap-screenshots/admin/users-bn-dark-390.png` |
| L6 | Medium | NID review dialog: email and mobile number overlap. | `bootstrap-screenshots/admin/kyc-detail-en-light-390.png` |
| L7 | Medium | User tab bar is clipped; later tabs are hidden with no hint, and the active tab is not scrolled into view. | `bootstrap-screenshots/user/posts-en-light-390.png` |
| L8 | Low | Table dates wrap onto four lines. | `bootstrap-screenshots/admin/audit-en-light-390.png` |
| L9 | Low | Login, register and reset pages show no logo or link home on phones. | `bootstrap-screenshots/public/login-en-light-390.png` |

### Text and translation

| ID | Severity | Bug | Screenshot |
|---|---|---|---|
| T1 | High | All 284 institutions have no Bangla name (`name_bn` empty), so the Bangla UI lists them in English. Areas are complete. (Data gap; Phase 1.) | `bootstrap-screenshots/public/universities-bn-dark-1280.png` |
| T2 | Medium | Delivery dashboard warning reads "I have read and accept the rules" (the button text reused as the message), as if already accepted. | `bootstrap-screenshots/delivery/dashboard-en-light-390.png` |
| T3 | Medium | Hard-coded English in Bangla UI: "Publisher", "Bio", status `active`, role badges, "Title (EN)", "Rules (EN)", audit headers "Action / Target" and raw action codes. | `bootstrap-screenshots/user/sell-bn-dark-1280.png`, `bootstrap-screenshots/user/profile-bn-dark-1280.png`, `bootstrap-screenshots/admin/rules-bn-dark-1280.png`, `bootstrap-screenshots/admin/audit-bn-dark-1280.png` |
| T4 | Medium | Wrong labels: "Post a job" calls the post type "Status"; "Create listing" has two fields both labelled "Category". | `bootstrap-screenshots/user/posts-new-en-light-390.png`, `bootstrap-screenshots/user/sell-bn-dark-1280.png` |
| T5 | Low | Delivery "My deliveries" page is titled "My orders". | `bootstrap-screenshots/delivery/jobs-bn-dark-1280.png` |
| T6 | Low | Courier rating shows Latin digits (`0.0`) in Bangla. | `bootstrap-screenshots/delivery/dashboard-bn-dark-1280.png` |
| T7 | Low | "Terms and Privacy Policy" is plain text; there is nothing to open. | `bootstrap-screenshots/public/register-en-light-390.png` |

### Found by reading code (not seen on screen)

- Payouts and Reports table headers ("Order", "Target"), the "Refund" button, and payout / conversation type values are hard-coded English.
- Rejecting a role or a fee payment sends a fixed reason ("not eligible", "TrxID not found"); the admin cannot enter one.
- Blocking a user uses the browser `prompt()` dialog.
- The notification bell marks everything read on click and shows no list.

## Question for the owner

The product rule says "one Gmail + one phone = one account", but registration accepted non-Gmail addresses (the test used `@example.com`). Should registration be Gmail-only?

## Not covered

- Listings, orders, courier offers, payments, payouts, jobs, chat, reviews and reports: pages were seen **empty only**; no detail pages were opened.
- Reduced-motion mode, keyboard and screen-reader accessibility, and measured colour contrast.
- Real phones and browsers other than headless Chromium.
- Docker images for `api` / `web`, nginx, and CI.

## About the screenshots

188 PNGs (about 28 MB) in `docs/bootstrap-screenshots/<public|user|delivery|shop|admin>/`, named `page-language-theme-width.png`: `bn-dark` and `en-light`, at 390 and 1280 px. Overflow was also measured at 360 px.

- The round cursor ring/dot, the bottom bar appearing mid-page on tall shots, and grey loading blocks (`public/browse-bn-dark-390.png`) are capture artefacts.
- The home "How it works" cards look blank in `public/home-*` shots only because they animate in on scroll; `public/home-scrolled-bn-1280.png` shows them.
- QR codes, backup codes and personal fields belong to the deleted test database.
- Consider keeping the PNGs out of git. The script is saved as `bootstrap-screenshots/_harness/e2e_bootstrap.py` for reference (it contains machine-specific paths).

## Status after Phase 8 (28 November 2026)

| Bugs | State |
|---|---|
| F1 | Fixed: `get_db` commits before the response (`tests/test_commit_order.py`) |
| F2 | Fixed: checked in the browser (change password → login → console, no second prompt) |
| F3 | Already fixed before Phase 8 (`/me` returns bio and skills); now covered by a test and a browser check |
| F4 | Fixed: after submitting, the banner says the NID is waiting for review |
| L1–L9 | Fixed; no horizontal overflow at 360 / 390 / 1280 px on any captured screen |
| T2–T6 | Fixed |
| T7 | `/terms` and `/privacy` open, but hold placeholders until the legal text exists |
| T1 | **Open (data):** 121 active institutions still have no Bangla name |
| Found by reading code | Fixed: headers and values translated; the admin types the reason for rejections and blocks (dialog, no `prompt()`); the bell lists notifications and marks them read only on request |
| Gmail-only question | **Open** (decision 23) |

Screenshots: `phase-08-screenshots/before/` and `phase-08-screenshots/after/`.

## Manual test of 28 November 2026: four reported problems (fixed)

**Diagnosis (evidence).** `campushaat-db-1`, `-api-1` and `-web-1` were `Exited (255)` (they had no restart policy; the notifier and scheduler, which had one, were running and logging `redis unavailable`). Nothing listened on port 8000. Through Vite, `/api/v1/institutions?limit=30` and `/api/v1/listings?page_size=8` answered `502` with `http proxy error … ECONNREFUSED` in the Vite log. With the API running, both answered `200` (297 institutions). The README's host commands could not start it either: `make migrate` failed with `'alembic' is not recognized` because the Makefile ignored `backend/.venv`. The development database was also one migration behind (`0009`, head `0010`). Node resolves `localhost` to `::1` and `127.0.0.1`; Node 24 tries both, so that was not the cause here.

| Problem | State |
|---|---|
| Sign-up: university list says "nothing here yet" | Fixed. Cause: API/database not running; the picker showed a failed request as "no results". Now loading, error with Retry and "no match" differ |
| Home: "something went wrong" instead of listings | Fixed. Same cause; the message now says the server cannot be reached |
| Home: products by category | Done (`GET /listings/by-category`, chips, quick filters) |
| Theme switch as a Light / Dark / System menu | Done |

Hardening: Makefile uses the venv; `make api` binds `127.0.0.1`; `make dev`, `make doctor`; `/health/ready` and a startup warning when reference data is missing; Vite proxies to `127.0.0.1` (`VITE_API_TARGET`); database, Redis, API and web restart `unless-stopped`.

Found by the new browser tests and fixed: the Retry button submitted the sign-up form; the theme menu could not take keyboard focus; searching "dhaka" did not list the University of Dhaka within the first 30.

Screenshots (390 and 1280 px, bn/en, light/dark): `home-theme-screenshots/`. T1 (institutions without a Bangla name) is still open; the picker falls back to English.

## Sign-up always failed (5 December 2026, fixed)

**Report:** "Create account" showed only *কিছু একটা ভুল হয়েছে* (`errors.generic`).

**Cause:** the API ran the current branch against a database still at migration `0010`; the code needs `0011`. Every
`INSERT INTO pending_registrations` failed (`column "totp_secret_enc" ... does not exist`, five times in the Postgres log,
12:42-12:44), the API answered `500 internal_error`, and the UI had no words for that code. Nothing had said the database
was old: `/health/ready` answered `ready` and startup was silent (`make doctor` would have said so).

**Reproduced** on a throwaway database: current code at `0010` gives 500, the same request after `alembic upgrade head`
gives 202. Not a validation problem (the request reached the INSERT) and not a stuck account (the database had no users).

**Fix for a machine in this state:** `make migrate` (or `make dev`). A compose stack built from older code then needs
`docker compose up -d --build`. Both were done on the owner's machine on 5 December 2026 (database dump taken first, in
the git-ignored `backups/`); `make doctor` is all green afterwards. **Guards:** the API now warns at startup in
development and refuses to start in production, `/health/ready` is 503, errors carry a reference id, and
`backend/tests/test_signup_errors.py` covers it. Screenshots: `phase-16-screenshots/`.
