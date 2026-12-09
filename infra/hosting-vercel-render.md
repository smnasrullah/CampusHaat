# Hosting: web on Vercel, API on Render

```mermaid
flowchart LR
  B[Browser] -- "HTTPS /api/v1/* (same origin, cookies)" --> V[Vercel<br/>campushaat.vercel.app]
  V -- "rewrite /api/:path*" --> R[Render web service<br/>campushaat-api.onrender.com]
  B -- "WSS /api/v1/ws (VITE_WS_BASE, ticket in first frame)" --> R
  R --> P[(Supabase Postgres<br/>pooler, session mode :5432)]
  R --> U[(Upstash Redis<br/>pub/sub, rate limits, presence)]
```

## Why the socket does not go through Vercel

`frontend/vercel.json` rewrites `/api/:path*` to Render. That works for HTTP, but **a rewrite cannot carry a WebSocket**.
Vercel forwards the request without its `Upgrade` header. Render then sees a plain `GET /api/v1/ws`, has no such HTTP
route, and answers 404. So the browser connects straight to Render:

- `VITE_WS_BASE=wss://campushaat-api.onrender.com` in Vercel's environment variables (Production and Preview), then
  **redeploy**, because Vite reads it at build time. The code is in `frontend/src/lib/wsUrl.ts`.
- HTTP stays on the Vercel origin, so the refresh cookie remains first-party and `COOKIE_SAMESITE=strict` keeps working.
- The socket needs no cookie. It signs in with a single-use ticket (`POST /api/v1/ws/ticket`, fetched over that
  same-origin HTTP) sent in the **first frame**. The ticket never goes in the URL, because Render and Cloudflare log URLs.
- Render checks the socket's `Origin` against `CORS_ORIGINS`, so `https://campushaat.vercel.app` must be listed there.

Checked 2026-12-09:

| Request | Answer |
|---|---|
| Upgrade to `wss://campushaat.vercel.app/api/v1/ws` | 404, from Render via Vercel |
| Upgrade to `wss://campushaat-api.onrender.com/api/v1/ws` with `Origin: https://campushaat.vercel.app` | 101 |

## Render settings checklist (no values here; set them in the dashboard)

| Setting | Value | Why |
|---|---|---|
| Health check path | `/health` | Liveness only: no database, no Redis. Never `/health/ready` (a slow database would restart a healthy server) |
| `ENV` | `production` | Refuses to start half-configured |
| `CORS_ORIGINS` | `["https://campushaat.vercel.app"]`, plus any custom domain | HTTP CORS and the socket's Origin check |
| `FRONTEND_BASE_URL` | `https://campushaat.vercel.app` (the address users actually open) | Links in emails. The API warns at start, and `make doctor` reports it, when this is not one of `CORS_ORIGINS` |
| `COOKIE_SECURE` / `COOKIE_SAMESITE` | `true` / `strict` | HTTP is same-origin through the rewrite |
| `REDIS_URL` | the Upstash `rediss://` URL | Chat fan-out across workers, rate limits, presence |
| `DATABASE_URL` | the Supabase **pooler** URL with `postgresql+asyncpg://` | |
| `DB_POOLER` | `session` for port 5432, `transaction` for 6543 | 6543 needs prepared statements off (done by the setting) |
| `DB_SSL` | `require` | Supabase requires TLS |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | `3` / `2` | Free-tier connection limits. The API logs the total at start |
| `DB_MAX_CONNECTIONS` | your pooler's client limit (Supabase dashboard, Database settings) | Makes the startup check warn when the pool could exceed it |
| `WEB_CONCURRENCY` | `1` on the free plan (512 MB) | Each worker holds its own pool and memory |
| `TRUSTED_PROXIES` | see "Open decision" below | |

The Dockerfile listens on `$PORT` when Render sets it, and runs `alembic upgrade head` and the reference seed before
serving. One instance only, so there is no migration race. On shutdown uvicorn sends close code 1012 to every socket
and waits up to 20 s. Clients come back within about 1.5 s of the new instance being up.

## The free plan: what it does and does not give you

Render's free web service **sleeps after about 15 minutes without traffic**, and the first request then takes 30 to 60 s
(measured 64 s on 2026-12-09). While it sleeps, the socket drops and HTTP waits. The site now copes with this calmly:

- After 8 s without an answer a slim line says "The server is waking up…". The full "Cannot reach the server" page
  appears only after 90 s.
- When it answers, everything that failed reloads by itself, and a sign-in interrupted on first load is retried, so
  nobody is logged out by a cold start.

To keep it awake, a free uptime monitor (UptimeRobot, Better Stack, cron-job.org) can request
`https://campushaat-api.onrender.com/health` every 10 minutes. This only **reduces** cold starts. A free instance still
restarts at Render's discretion and has no uptime promise. **The real fix is a paid always-on instance** (Render
Starter or above).

**Not running in this setup:** the `notifier` and `scheduler` processes from `docker-compose.yml`. A single web service
runs only the API. Without them:
- no push or email notifications are sent;
- no timed jobs run (`app/services/scheduled.py`):
  - the NID-deadline sweep;
  - order auto-completion;
  - expiry of unpaid orders;
  - courier auto-off;
  - expiry of unfinished registrations;
  - **payment-gateway polling**;
  - purges;
  - **database backups**.

They need a Render background worker for each, or a cron job running `python -m app.scripts.scheduler --once`
(both paid).

## Keep web and API on the same commit

Vercel builds `main`. Render auto-deploys `feat/verification-methods`. Today both happen to run the same commit, but
the next push to either branch puts a frontend and an API from different code in front of users. After this branch
merges, set Render's auto-deploy branch to **`main`**. Both then deploy from every merge, and the API's migrations run
before it serves.

## Open decision: client IPs behind two proxies

The API is started with `--no-proxy-headers`, and `TRUSTED_PROXIES` is empty, so it sees Render's proxy address as the
client. Every user therefore shares **one** rate-limit bucket (sign-in attempts, socket connects, telemetry). Trusting
`X-Forwarded-For` needs the proxies' address ranges, and Vercel publishes no stable list. Recorded in
`docs/09-ROADMAP-AND-OPEN-DECISIONS.md`.
