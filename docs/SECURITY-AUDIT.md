# Security audit (Phase 10), 2026-11-28

Scope: `backend/app` (core, routers, services, models), migrations, the web proxy and the parts of the frontend that carry
security behaviour. Method: manual review against OWASP ASVS L2 and the API Security Top 10, a failing test per finding,
the fix, then scanners and the browser flows against a throwaway Docker stack.

**Limit of this audit:** it was done by an AI assistant, which cannot claim to be independent of the way the code was
written. It is not a penetration test by a third party. Have one done before real NID data is stored.

## Result
No critical finding. **6 high, 12 medium, 6 low**; all fixed, each with a regression test in
`backend/tests/test_security_audit.py` or `test_security_concurrency.py` (races; PostgreSQL only). All of them failed on
the code before the fixes, except two control cases that must pass on both. What is left is under "Residual risks".

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| SA-01 | High | Unlimited authenticator-code guessing on payout wallet change and admin creation | Fixed |
| SA-02 | High | Parallel requests bypassed lockout, TOTP replay protection and single-use backup codes | Fixed |
| SA-03 | High | Concurrent orders oversold stock; concurrent cancellations lost returned stock | Fixed |
| SA-04 | High | Production started with empty or short signing keys and insecure cookie settings | Fixed |
| SA-05 | High | An admin who took part in an order could decide it with admin powers (release disputed money to themselves) | Fixed |
| SA-06 | High | Role endpoints could revoke or restore the admin role without a step-up, and approve one's own application | Fixed |
| SA-07 | Medium | Password change and authenticator re-enrolment ignored the lockout; a temporary password could be "changed" to itself | Fixed |
| SA-08 | Medium | One refresh token used in parallel created two live token chains, hiding theft | Fixed |
| SA-09 | Medium | A recovery link's single try could be multiplied by parallel requests | Fixed |
| SA-10 | Medium | CAPTCHA failure counter was per spelling of an email / phone, not per account | Fixed |
| SA-11 | Medium | Every courier in an area saw buyer and seller ids, the buyer's note and history of open orders | Fixed |
| SA-12 | Medium | Payment transaction ids were shown to seller and courier in the order history | Fixed |
| SA-13 | Medium | One NID could be submitted by two accounts at the same moment (no unique index) | Fixed |
| SA-14 | Medium | NID upload accepted any bytes after a magic number, left images on disk when refused, and had no rate limit | Fixed |
| SA-15 | Medium | Audit log rows could be updated, deleted or truncated | Fixed (see R-09) |
| SA-16 | Medium | Admin views of personal data (user list, applications, NID and recovery queues) were not audited | Fixed |
| SA-17 | Medium | The proxy appended to a client-supplied `X-Forwarded-For`; with private-range trusted proxies an address could be forged | Fixed |
| SA-18 | Medium | No content security policy; email-link tokens written to proxy access logs | Fixed |
| SA-19 | Low | Validation errors echoed the submitted values (including passwords) | Fixed |
| SA-20 | Low | SQL parameters in error logs, query strings (phone searches) in API access logs, API schema served in production | Fixed |
| SA-21 | Low | A half-finished authenticator re-enrolment survived a password reset | Fixed |
| SA-22 | Low | Rejecting the NID of a blocked account turned the block into a re-openable closure | Fixed |
| SA-23 | Low | Malformed input caused 500s (non-ASCII digits, webhook fields, null profile fields) | Fixed |
| SA-24 | Low | A courier could withdraw an offer while the buyer was selecting it | Fixed |

## Details: exploit, test, fix
Tests are named `test_saNN_*`.

**SA-01.** With a stolen session, send `POST /wallet/payout-account` (or, from an admin session, `POST /admin/admins`) with
every 6-digit code; three codes are valid at any moment and nothing counted failures. *Fix:* one step-up helper
(`accounts.require_totp`): row lock, lockout after 5 failures, replay protection, failure audited
(`admin.step_up_failed`, `wallet.step_up_failed`).

**SA-02.** Fire N logins at once: each read `failed_logins = 0` and wrote 1, so the account never locked; N requests with
one valid code or one backup code all opened sessions. *Fix:* `accounts.lock_user` (`FOR NO KEY UPDATE`) before every
password or code check.

**SA-03.** Eight simultaneous orders for a listing with stock 2 created more than 2 orders, because each read the same
quantity. *Fix:* listing rows locked in id order for placing and restocking.

**SA-04.** `ENV=production` with `SECRET_KEY=` and `HMAC_KEY=` (as in `.env.example`) passed the startup check, so session
tokens and blind indexes used an empty or guessable key; `COOKIE_SECURE=false` also passed; `ENV=prod` skipped all checks.
*Fix:* keys of at least 32 characters, secure SameSite cookies, no wildcard CORS, Turnstile secret required, `ENV`
restricted to three values.

**SA-05.** An admin who sold an item calls `POST /orders/{id}/handover` on the disputed order: the actor resolved to
"admin", the order completed and the held money became payable to them. *Fix:* taking part wins over being admin
(`order_service.actor_for`); payment and refund rejection also refuse participants.

**SA-06.** `POST /admin/roles/{id}/reject` with another admin's role id removed their admin access; `.../approve` restored
a revoked admin role without the authenticator step-up `POST /admin/admins` requires; an admin could approve their own
courier or shop application. *Fix:* only delivery / shop roles, approve only `pending`, never one's own.

**SA-07.** A stolen session could guess the password on `/auth/password/change` without limit, and re-enrolment kept
working on a locked account. *Fix:* lockout and rate limit; the new password must differ.

**SA-08 / SA-09 / SA-24.** Parallel use of a refresh token, a recovery link, or select-versus-withdraw. *Fix:* row locks.
The web app now uses a Web Lock so tabs refresh one after another (otherwise two tabs would count as reuse).
`/auth/recovery/complete` also allows 5 password tries per request per hour.

**SA-10.** Alternate `ab.cd@gmail.com`, `abcd+1@gmail.com`, `+8801...` / `01...` from changing addresses: no CAPTCHA was
ever demanded. *Fix:* the counter is keyed on the canonical identifier.

**SA-11.** `GET /delivery/requests` returned the full order; `/users/{id}` then gave names. *Fix:* a reduced shape
(`CourierRequestOut`): items, value, payment method and the two areas.

**SA-12.** `GET /orders/{id}` events carried `payment verified trx=...`. *Fix:* removed; migration 0010 cleans old rows.

**SA-13.** *Fix:* partial unique indexes on live submissions per NID and per account (migration 0010).

**SA-14.** *Fix:* images are fully decoded before anything is written (originals are kept as evidence), files are removed
if the insert fails, 10 submissions per account per hour (also bounds probing which NIDs exist).

**SA-15.** *Fix:* ORM guard and PostgreSQL triggers refusing UPDATE, DELETE and TRUNCATE.

**SA-17 / SA-18.** *Fix* (`frontend/nginx.conf`): the proxy overwrites `X-Forwarded-For`; CSP without inline scripts (the
theme bootstrap moved to `/theme.js`), plus Permissions-Policy and COOP; access logs without query strings or referrers;
only WebSocket upgrades are forwarded.

## Questions from the audit brief

**Can an admin be created without a TOTP re-authentication?** Through the API, no longer: `POST /admin/admins` with a
locked, rate-bounded step-up is the only way (SA-01, SA-06). Anyone with a shell on the server can run
`scripts/create_admin.py` (by design; it is audited).

**Can audit logs be altered?** Not through the API, the ORM or ordinary SQL. The database owner can drop the triggers (R-09).

**Are NID views logged?** Yes: `admin.kyc_view`, `admin.kyc_file_view`, and now the queue listing. Files are admin-only,
confined to `storage/kyc`, and `no-store`.

**Courier areas visible to admin only?** Yes: service areas and address appear only in `/admin/roles/pending` and in the
courier's own `/delivery/me`.

**Do couriers see only what they need?** For open requests, yes (SA-11). Names after assignment: see R-02.

**Do buyers ever see the seller's phone?** No endpoint returns another user's email or phone to a non-admin.

**Checked with no finding:** JWT algorithm pinned to HS256 with purpose and expiry checks; access token bound to a live
session; membership checks on chat, attachments, contracts, work files and the WebSocket (token in the first frame, session
re-checked); saved searches, wishlist, cart, notifications and sessions scoped to the caller; money endpoints idempotent
with unique ledger events; media and storage keys not traversable; Web Push and SNS certificate URLs restricted (SSRF);
CSV formula injection escaped; CSRF: the only cookie-authenticated routes are refresh and logout (httpOnly,
SameSite=Strict, no readable cross-origin answer); CORS is an allow-list; request bodies are explicit schemas (no mass assignment of owner, role, status or price
snapshot fields).

## Scanners

| Tool | Result | Justification of what remains |
|---|---|---|
| bandit (`app`, `alembic`) | 0 high, 1 medium, 12 low | Medium: SHA1 in `sns.py` is AWS SNS signature version 1, accepted only for our topic. Low: asserts in seed builder and a money invariant (production does not run with `-O`), `pg_dump` subprocess with fixed arguments and no shell, best-effort `try/except/pass`, empty-string "password" false positive |
| semgrep (python, owasp, security-audit, jwt, react, typescript, docker, nginx, actions) | 22 | 15 mutable GitHub Action tags (R-14); SHA1 as above; nginx `$host` (the app builds links from `FRONTEND_BASE_URL`, never from Host); h2c rule (upgrade is limited to `websocket` by a `map`); `add_header` in `location` (the policy and nosniff are repeated there). Two parse notices on the `ci-ok` shell line |
| pip-audit | requirements: none | Only `pip` 25.0.1 in the local virtualenv (build tooling, not imported by the app) |
| npm audit | frontend 4 moderate, e2e 0 | `glob` / `minimatch` under the PWA build step; build time only, input is our own files. CI fails on high and above |
| ZAP baseline | 0 failures, 62 passes, warnings only | Baseline is passive and unauthenticated. Missing `Cross-Origin-Resource-Policy` and `Permissions-Policy` on `/assets/` were added afterwards and checked by request (ZAP not rerun). Left: `style-src 'unsafe-inline'` (the UI sets inline styles), no `Cross-Origin-Embedder-Policy` (would constrain the Turnstile frame), informational notes (cacheable static files, `localStorage` holds theme / language / UI choices) |
| sqlmap | 9 GET endpoints, no parameter injectable | Listings (2 sets), areas, institutions, postings, admin users and audit logs at level 3 / risk 2; user lookup and skills at level 1 / risk 1 with UNION limited to 8 columns (the deeper run did not finish in time). POST bodies and path parameters were not fuzzed (typed by Pydantic). Throwaway local stack standing in for staging |

Also checked on the running stack: a forged `X-Forwarded-For` did not reach the audit log; `UPDATE` and `DELETE` on
`audit_logs` were refused by the database; the browser flows and public pages raised no content-security-policy
violation (service worker active, light and dark at 360 px), while an injected inline script was blocked.

## Residual risks

| ID | Risk | Suggested action |
|---|---|---|
| R-01 | No independent penetration test; the real bKash sandbox, SMS and mail providers were never exercised | External test on staging before launch |
| R-02 | Full names: `GET /users/{id}` is public; delivery offers carry `courier_id`, so the "first name only" rule can be bypassed; order chats list full names | Product decision: first names in profiles / chats, or drop the rule |
| R-03 | Lockout can be turned against a user (5 wrong passwords lock for 15 min); a stolen session can lock its owner by failing step-ups | Keep; watch lockout volume, consider per-device allowances |
| R-04 | Password reset needs only the authenticator or a backup code | Consider adding an emailed link as a second factor |
| R-05 | A 5 to 10 minute MFA or setup token issued before a password reset stays usable (a valid code is still needed) | Bind them to a password version |
| R-06 | One admin can block other admins without a step-up, and can both propose and approve a refund or recovery | Step-up for actions on admins; second approver once there are several |
| R-07 | NID images are not encrypted by the app, keep EXIF, and have no retention or deletion rule | Encrypted volume, retention policy (legal) |
| R-08 | `HMAC_KEY` cannot be rotated | Build rotation before it is ever needed |
| R-09 | The app connects as the table owner, who can disable the audit triggers | Separate runtime DB role; ship audit logs off the host (Phase 11) |
| R-10 | No TLS or HSTS yet. A proxy in front of `web` would make every client share one address until `set_real_ip_from` is set; never publish the API port directly while `TRUSTED_PROXIES` is set | Phase 11 |
| R-11 | Upload bodies are received before authentication; only nginx size caps, no request rate limit at the edge (also covers refused webhooks, each writing an audit row) | Edge rate limits / WAF (Phase 11) |
| R-12 | Accounts without a verified NID can chat; opening an empty conversation and filing reports are not rate limited | Decide, then limit |
| R-13 | A courier who knows an order id can offer outside their service areas (the buyer still chooses) | Check areas in `create_offer` |
| R-14 | Python dependencies are unpinned; GitHub Actions use mutable tags | Lock file with hashes; pin actions to commit SHAs |
| R-15 | Work files are not virus scanned; chat is neither encrypted nor moderated; backups are local and unencrypted | Phase 11 and moderation decisions |
| R-16 | Small timing differences remain between known and unknown accounts on login, reset and recovery start | Accept; rate limits and CAPTCHA bound probing |

Older items in `06-SECURITY.md` "Known limits" still apply.

## Needs legal review before real users
1. **NID collection:** lawful basis and consent wording, whether storing NID images and numbers is permitted at all or an
   official verification service must be used, retention and deletion after rejection or account closure, who may view them.
2. **Personal data protection law in force at launch:** privacy notice, data-subject requests (access, correction,
   erasure versus the append-only audit log and ledger), breach notification duties and deadlines, processing of minors'
   data, data location and transfer abroad (mail, SMS, CAPTCHA, push, object storage, hosting).
3. **Payments:** holding buyers' money (escrow) and paying it out may need a Bangladesh Bank licence or a licensed partner;
   whether bKash / Nagad terms allow collecting and paying out through the wallets used in `manual` mode; merchant terms
   for the API mode; refund obligations; record keeping and tax.
4. **Platform duties:** digital-commerce rules, SMS sender rules, handling of reported messages and law-enforcement
   requests, terms of service covering couriers.

## Behaviour changes to know about
- Run `make migrate` (0010). It fails if two live submissions already share an NID or an account.
- Production refuses to start with weak keys or insecure cookie / CORS settings.
- Admins act as buyer, seller or courier on their own orders.
- `/delivery/requests` returns the reduced shape.
- NID uploads must be real images; the same new password is refused.

## Verification run (2026-11-28, on the fixed code)

| Check | Result |
|---|---|
| Backend, SQLite | 337 passed, **1 failed**, 27 skipped (PostgreSQL-only and optional) |
| Backend, PostgreSQL | 362 passed, **1 failed**, 2 skipped; includes all race tests |
| Migration 0010 | upgrade, `alembic check`, downgrade to base and upgrade again on PostgreSQL |
| Browser flows against the Docker stack | 12 of 12 passed |
| `ruff`, TypeScript, 201 frontend unit tests, i18n check, build | passed |

The one failure is `test_money_properties.py::TestLedgerMachine`: a refund borne by the platform can push
`platform_escrow` below zero. It predates this audit (the money rules and that test are unchanged, and it is the open
item in `09-ROADMAP-AND-OPEN-DECISIONS.md`). It is randomised, so a run can pass, as the pre-audit SQLite run did
(296 passed). It needs a product decision and keeps CI red when it triggers. The visual regression suite was not run.

Test fixture change: `tests/helpers.py` now uses a real 1x1 PNG, because NID uploads are decoded.

## Reproduce
```
cd backend && pytest -q                      # SQLite; race tests are skipped
make test-pg                                 # everything, on a throwaway PostgreSQL
ruff check . && bandit -r app alembic && pip-audit -r requirements.txt
make e2e-stack                               # browser flows through nginx
```
