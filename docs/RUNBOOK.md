# Runbook

For whoever keeps the hosted site running. The setup is in `infra/hosting-vercel-render.md`. Symptoms by name are in
`docs/TROUBLESHOOTING.md`.

## Health endpoints (no sign-in, no personal data)

| Endpoint | Meaning | Use |
|---|---|---|
| `GET /health` | The process answers. Touches no database or Redis | The platform's health check and uptime monitors. **Only this one** |
| `GET /health/ready` | Database reachable, migrations at head, reference data seeded. 503 with the failing check | After a deploy, and when pages show errors |
| `GET /health/realtime` | `{"broker": "redis" or "memory"}`, 503 `degraded` when Redis does not answer | When chat stops updating live |

A Redis outage is **not** an outage of the site. Sockets close with 1013, clients poll (5 s in an open chat, 30 s for
badges), and they reconnect by themselves once Redis is back.

## What the user sees, and what it means

| On screen | Meaning |
|---|---|
| Nothing | All is well, or **only** the live socket is down: the app polls and the messenger header shows a small grey dot, "Live updates paused" |
| "You are offline…" | The browser has no network. Not a server problem |
| "The server is waking up…" (after 8 s without an answer) | The API answers nothing. On Render's free plan this is a cold start (30 to 60 s) |
| "Cannot reach the server" page (after 90 s) | The API is really down: check Render's events and logs |

The connection line never reports the live socket. Since Phase 23-0, a socket that could not open (on the hosted site
it went through the Vercel rewrite and got 404) kept "Reconnecting…" on screen while every page loaded. Phase 24 fixed
that. A regression test (`ConnectionBanner.test.tsx`) guards it.

## Log lines to search for (Render, Logs)

| Line | Meaning |
|---|---|
| `realtime.drop code=… attempt=… connected_ms=… hidden=…` | A browser lost its socket without asking. At most one per tab per minute. Only reason codes, no user, no IP |
| `realtime.refused reason=broker_unavailable` | A socket was refused because Redis pub/sub is down |
| `redis subscriber failed: …` / `redis publish failed: …` | Redis unreachable; delivery falls back to polling |
| `database pool: up to N connections …` | Printed at start: workers × (pool + overflow) |
| `database pool: … exceeds DB_MAX_CONNECTIONS` | The pool could open more connections than the database allows: lower `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` |
| `FRONTEND_BASE_URL (…) is not one of CORS_ORIGINS` | Links in emails lead to the wrong site |
| `REDIS_URL is not set` | Live events reach only one worker: run one worker |

Close codes in `realtime.drop`:

| Code | Meaning |
|---|---|
| 1006 | The network or a proxy cut the connection (no close frame) |
| 1012 | The server restarted (deploy) |
| 1013 | Redis down |
| 4000 | No pong within 10 s in a visible tab |
| 4401 | Sign in again |
| 4408 | Silent for 75 s |
| 4429 | Too many sockets or connects |

## Alert thresholds (set them in your monitor)

| Signal | Warn | Act |
|---|---|---|
| `/health` from an uptime monitor | 2 failures in a row | 5 minutes down: Render events (crash, out of memory, failed deploy) |
| `/health/ready` | any 503 after a deploy | Migrations not applied, or the database is unreachable (check `DATABASE_URL`, `DB_SSL`, the pooler) |
| `realtime.drop` lines | > 30 per hour with code 1006 and short `connected_ms` | Something cuts sockets: a proxy idle timeout under 30 s, or an instance restarting (memory) |
| `realtime.drop` with 4401 | > 10 per hour | Tickets failing: clock skew, or `WS_TICKET_SECONDS` too short for slow networks |
| `redis … failed` | any burst | Upstash limits (requests per day on the free plan) or an outage |
| p95 request time (Render metrics) | > 1.5 s | Database far from the API region, or a pool that is too small (`QueuePool limit … timeout`) |

## Database

- Engine settings come from env (`.env.example`, "Database connections"). Every connection is checked before use
  (`pool_pre_ping`) and replaced after 280 s (`DB_POOL_RECYCLE`), below the usual 5-minute idle cut of managed Postgres.
- `statement_timeout` (30 s) and `idle_in_transaction_session_timeout` (60 s) are set on every new connection. Behind a
  transaction pooler (`DB_POOLER=transaction`) they cannot be, so set them on the role instead:
  `ALTER ROLE <user> SET statement_timeout = '30s'`.
- `too many connections` / `remaining connection slots are reserved`: lower `DB_POOL_SIZE` / `DB_MAX_OVERFLOW`. Count
  every process (API workers, notifier, scheduler) and any other app using the same database.
- `prepared statement "__asyncpg_…" already exists` / `does not exist`: you are on a transaction pooler (port 6543).
  Set `DB_POOLER=transaction`.
- `SSL connection is required` or a TLS error: set `DB_SSL=require`.
- Check the connection from any machine with the same environment: `cd backend && python -m app.scripts.check_db`
  (reads only, hides the password). On a running API: `GET /health/db` answers `{"ok":true,"ms":N}`, or 503 with the
  error's class name only. The platform's health check stays `/health`.
- `postgres://` / `postgresql://` URLs and `?sslmode=` are accepted (turned into asyncpg's form; `DB_SSL`, when set,
  wins). Port 6543 is treated as a transaction pooler even with `DB_POOLER=none`.
- At startup (API and migrations) an unreachable or full database is tried five times (1, 2, 4, 8 s apart;
  `DB_CONNECT_TIMEOUT` limits each try). A wrong password fails at once.

## Background work and backups

With `RUN_BACKGROUND_IN_API=true` the scheduler and the notifier run inside the API (`core/background.py`). Look for:

| Line | Meaning |
|---|---|
| `background: scheduler running in the API process (N jobs)` | Started, 30 s after the API |
| `job=<name> status=ok ms=… <counts>` | One job run. `status=skipped reason=already_running`: another worker holds its lock (fine) |
| `job=<name> status=failed error=<Type>` | A job failed; the next run tries again. `database_backup` failures carry `detail=` (our own text, no data) |
| `job=database_backup status=ok created=1 … uploaded=1` | Today's dump is off-site (`backups/` in the bucket) |
| `notifier pass failed: <Type>` | Database or Redis restarting; the loop keeps going |

Restore a backup: `infra/hosting-vercel-render.md` "Backups that survive the instance". Try it once before you need
it, against a scratch database.

## Deploy

Render runs `alembic upgrade head`, then the reference seed, then the API (`backend/Dockerfile`). Sockets get 1012 and
come back within about 1.5 s once the new instance is up. Web and API must deploy from the same branch
(`infra/hosting-vercel-render.md`). After a deploy: `/health/ready` must answer `ready`.
