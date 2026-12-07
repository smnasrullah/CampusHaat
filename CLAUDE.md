# CampusHaat — project memory for Claude Code

Marketplace + freelance platform for Bangladeshi university / medical-college students and teachers. Account types (one per `users` row, `users.account_type`): user (buyer+seller+poster+taker), shop, delivery, admin. Read `docs/00-OVERVIEW.md` first.

## Commands
- `make install | db-up | migrate | seed | admin | api | web | test | lint | build | secrets | e2e | e2e-visual | e2e-stack | chat-test | load-test | load-ws` (browser tests: `docs/12-TESTING-AND-CI.md`; chat load: `docs/11-LOAD-TEST.md`)
- Backend tests: `cd backend && pytest -q` (SQLite, fast). Lint: `ruff check .`. Frontend: `cd frontend && npx tsc --noEmit && npm run build`.

## Architecture rules
- `routers` = HTTP only. Business and money logic lives in `backend/app/services/`. State transitions only through `services/order_state.py` (+ update `docs/03-WORKFLOWS.md` and tests when it changes).
- Python 3.12, FastAPI, SQLAlchemy 2.0 async, Alembic (never edit an applied migration; add a new one), Pydantic v2. Money = `Decimal`/`Numeric(12,2)`, never float. Datetimes tz-aware UTC via `UTCDateTime`/`utcnow()`.
- Frontend: React 19 + TS strict, Tailwind tokens in `src/index.css` (no hard-coded colours), TanStack Query for server state, zustand only for auth/workspace, access token in memory only.
- Errors: `AppError` with a stable `code`; frontend maps `code` → i18n key `errors.<code>`.

## Security rules (non-negotiable)
- Passwords argon2id; PII (email, phone, NID, DOB, TOTP secret) Fernet-encrypted + HMAC blind index for lookup/uniqueness. Tokens stored hashed. See `docs/06-SECURITY.md`.
- Every route has an explicit auth dependency (`CurrentUser`/`ActiveUser`/`MemberUser`/`SellerUser`/`CourierUser`/`AdminUser`/…, built on `require_account_type`); every `{id}` route checks ownership/membership (no IDOR) and has a test.
- Every lookup by email / phone is scoped by account type (`accounts.find_user(db, identifier, account_type)`); an account of another type must answer exactly like no account.
- Never log PII, tokens, TrxIDs with phone numbers, or NID data. Never weaken a check to pass a test. NID images are admin-only, `no-store`, access audited.
- Chat bodies, edit history and chat photos are encrypted at rest (AES-256-GCM, per-conversation key wrapped by `MESSAGE_MASTER_KEYS`). Read and write them only through `services/chat_keys.py` (never a plaintext column, never log message text). Admins never browse chats: only `support` chats and the messages a report covers, decrypt audited with a reason. WebSocket auth = single-use ticket, never the access token. See `docs/06-SECURITY.md` "Chat encryption".
- `.env` and `backend/storage/` are never committed.

## Product rules
- **No demo/fake data** anywhere, including tests that write to a real DB. Reference data only (areas, institutions, categories).
- One Gmail + one phone = one account **per account type** (canonicalised): the same person may hold a user, a delivery and a shop account, each with its own credentials. Admin accounts are created only by an admin.
- NID only for delivery and shop accounts (user accounts are ACTIVE after verification, no NID). NID unverified past deadline → account CLOSED (admin may reopen). Delivery / shop also need the admin's account approval (`approval_status`).
- Every user-facing string exists in both `en.json` and `bn.json`; Bangla is the default language. UI must work at 360px, in dark and light, with reduced-motion.
- Delivery partner area data is admin-only. Couriers must acknowledge the latest admin rules before bidding.

- Browser specs run under the console / network guard (`e2e/support/guard.ts`): a console error, failed request or 4xx / 5xx the browser sees fails the test. A spec that provokes one on purpose says so with `actors.allow(regex, why)`.

## Definition of done
`make lint test build` pass and the output is shown; new behaviour has tests; docs/diagrams updated; no TODO left without an entry in `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`.

## Style
Small focused commits. Ask before adding a dependency. Prefer boring, well-known libraries.
