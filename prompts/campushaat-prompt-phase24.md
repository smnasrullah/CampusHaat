# Phase 24 — Fix the repeating "Reconnecting… / আবার সংযোগ করা হচ্ছে…" banner and make hosting stable (backend, WebSocket, database)
**Model:** Opus 5.5 or Fable 5.2 (cross-cutting: frontend state machine + WebSocket + proxy + DB pool). Use plan mode for the plan, then implement. Branch `fix/realtime-stability`.
**Skills:** `superpowers` (systematic-debugging, verification-before-completion), `webapp-testing`.

## Role
Senior reliability engineer + full-stack developer. You do not guess: you reproduce, collect evidence from the browser, the server logs and the hosting platform, name the root cause, fix it, and prove it with a soak test.

## Problem (real report, screenshot)
After Phase 23 was completed, the site shows a yellow banner **"আবার সংযোগ করা হচ্ছে…" ("Reconnecting…")** again and again, **even after hosting**. This did **not** happen before Phase 23. The banner is the connection-status indicator added in Phase 23-0 (`navigator.onLine` + WebSocket heartbeat). The user wants: after hosting, **no backend / database / connection problems**, and no false "reconnecting" messages.

## What I suspect (verify each; the root cause may be one or several)
Frontend / protocol
1. The banner is driven by the **WebSocket only**: when the socket drops or the heartbeat times out the app says "reconnecting" although the HTTP API is perfectly fine → **false alarm**. Realtime failure must never be shown as "no internet".
2. **Auth on reconnect:** the access token (15 min) or short-lived WS ticket expires; the reconnect reuses the old one → server closes with 4401/1008 → infinite loop. Each reconnect must fetch a fresh ticket (after a silent refresh).
3. Heartbeat mismatch: client ping interval / timeout shorter than server pong or than the proxy's idle timeout; server never answers `ping` text frames; background-tab timer throttling (browsers slow timers to ≥ 1 min in hidden tabs) makes the heartbeat look dead; React StrictMode / multiple components each opening their own socket (several sockets per tab, reconnect storms); missing cleanup on route change; no backoff/jitter.
4. Wrong URL: `ws://` on an `https://` page (mixed content), wrong path/prefix behind the reverse proxy, `location.host` differs from the API host, VITE env var not set in the production build.
Hosting / infrastructure
5. **Platform can't hold WebSockets:** serverless hosts (e.g., Vercel/Netlify functions) don't support long-lived WebSockets; free tiers that **sleep/cold-start** (Render, Railway, Fly) drop connections.
6. **Reverse proxy** (nginx/Cloudflare/Caddy/load balancer) lacks `Upgrade/Connection` headers, has a **60 s idle timeout** shorter than the heartbeat, buffering on, HTTP/2 without WS support, or Cloudflare proxy settings blocking it.
7. **Several backend workers/instances without a shared pub/sub:** a message published in worker A never reaches sockets in worker B; sockets land on different instances after reconnect → missing events, perceived instability. Needs Redis pub/sub (Phase 6) or a single worker + sticky sessions.
8. Workers restarting/crashing (OOM, `--reload` in production, health-check kills), no graceful shutdown (close code 1012/1001 handling).
Database / API
9. **DB pool exhaustion or dropped idle connections:** `pool_size/max_overflow` too small for workers × concurrency, no `pool_pre_ping`, no `pool_recycle`, managed Postgres closing idle connections (Neon/Supabase/Render), connection-limit exceeded (`too many connections`), **PgBouncer/transaction pooler incompatible with asyncpg prepared statements** (needs `statement_cache_size=0` / `prepared_statement_cache_size=0`), SSL required (`sslmode=require`) but not configured, wrong `DATABASE_URL` host (internal vs public), migrations not applied on the hosted DB.
10. Long-running requests holding connections (WebSocket handlers keeping a DB session open for the connection's lifetime!). WS handlers must not hold a session open between messages.
11. CORS/cookie settings (`COOKIE_SECURE`, `SameSite`, domain) causing refresh failures → 401 loops that look like disconnects; clock skew affecting JWT/WS ticket expiry.

## Instructions
### 1. Evidence first (no fixes yet)
- Diff what Phase 23-0 changed in connection handling: `git log -p -- <connection/ws/notification files>`; list every place that opens a WebSocket or sets "reconnecting".
- Capture from a **hosted** run: browser DevTools → Network → WS (close code and reason of each drop, timing between drops, the URL), Console, failed requests; backend logs around each drop (uvicorn/gunicorn, proxy, platform logs), DB logs/connection count; `/health` and `/health/ready` responses; hosting config (provider, plan, workers, proxy, env vars — ask me for the provider name and URLs if you cannot see them; never print secrets).
- Reproduce locally with: (a) a proxy with 30 s idle timeout, (b) 2+ uvicorn workers without Redis, (c) token expiry (set short TTL), (d) background tab throttling, (e) Postgres idle kill. Pick which hypotheses are true with proof, and state the **root cause(s) in one sentence each**.
### 2. Fix the frontend connection model
- Replace the single "reconnecting" flag with a **connection state machine** with separate signals: `browserOnline` (navigator.onLine), `apiReachable` (lightweight HTTP `GET /health` ping with timeout, only when needed), `realtime` (connected / connecting / degraded-polling / failed). UI rules: show the banner **only** if the browser is offline **or** the API is unreachable for **> 8 s continuous** (debounced; hide with a 1 s delay to avoid flicker); if only realtime is down but HTTP works, show **no** warning — silently fall back to **polling** (every 15–30 s for notifications/unread counts, 5 s inside an open chat) and keep trying realtime in the background; at most a small subtle "live updates paused" dot in the messenger header.
- **One** socket per tab, owned by a singleton manager (no per-component sockets; correct under StrictMode); share across tabs via `BroadcastChannel`/SharedWorker if possible; close on logout; clean up on unmount.
- Reconnect: exponential backoff with jitter (1 s → 30 s cap), **fresh WS ticket on every attempt** (silent token refresh first), stop and re-login when the server says 4401 (auth) instead of looping, resume from `last_event_id` so nothing is missed, pause when tab hidden and resume on `visibilitychange`/`online`, heartbeat = application-level ping every **20–25 s** with 10 s pong timeout (tolerant to background throttling; check `document.hidden`).
- URL building from config: `wss://` on https, base from `VITE_API_BASE`/`VITE_WS_BASE` (documented in `.env.example` and the build), never hard-coded.
### 3. Fix the backend and hosting
- WebSocket endpoint: server-side ping every 20 s, handle client pings, proper close codes, per-connection and per-user limits, **no DB session held while idle** (open a short session per event), graceful shutdown (send 1012 "service restart" so clients reconnect quickly), membership checks unchanged, encryption unchanged.
- Multi-worker/instance correctness: Redis pub/sub adapter for the hub (documented env `REDIS_URL`); if Redis isn't available in the host, run **one** worker for WS or fall back to polling mode — make this automatic and logged.
- Database: production-grade engine settings from env — `pool_size`, `max_overflow`, `pool_timeout`, `pool_recycle` (< provider idle timeout, e.g. 280 s), **`pool_pre_ping=True`**, `connect_args` for SSL, `statement_cache_size=0` when behind PgBouncer/transaction pooling, sensible `statement_timeout` and `idle_in_transaction_session_timeout`; size pool so `workers × (pool_size + max_overflow)` stays below the DB's connection limit (compute and log it at startup); retry-once on transient connection errors for idempotent reads; request timeout and cancellation; no long transactions.
- Health: `/health` (liveness, no DB), `/health/ready` (DB reachable + migrations at head + seed ok), `/health/realtime` (hub/Redis status); wire platform health checks to `/health` only; startup runs `alembic upgrade head` safely (single instance, lock) before serving.
- Reverse proxy/platform config committed as files (`infra/`): nginx/Caddy WebSocket block (`Upgrade`, `Connection`, `proxy_read_timeout 3600s`, `proxy_buffering off`, `proxy_http_version 1.1`), Cloudflare notes (WebSockets on, no caching of `/api`), docker-compose prod profile, gunicorn+uvicorn worker settings (`--timeout`, `--keep-alive`, `--graceful-timeout`, no `--reload`), env checklist. If the chosen host cannot hold WebSockets, say so plainly and switch the app to **polling/SSE mode by config** instead of fighting it.
### 4. Observability so this is never a mystery again
- Client logs reason codes (no PII) to a `/telemetry/realtime` endpoint (rate-limited): close code, attempt count, duration, tab hidden?; server logs request id + reason; admin **Diagnostics** page (realtime connections count, reconnect rate, DB pool usage, p95 latency, last errors). Sentry (if enabled) with scrubbing. Alert thresholds documented in `docs/RUNBOOK.md`.
### 5. Tests & soak (prove it)
- Unit tests: state machine transitions (WS down + HTTP up ⇒ **no banner**; offline ⇒ banner; API down > 8 s ⇒ banner; flicker suppression), backoff + fresh ticket on each attempt, 4401 stops the loop, singleton socket, visibility handling.
- Backend tests: ping/pong, no DB session held while idle, graceful shutdown code, pool config validation, `/health*` behaviour, Redis hub fan-out across two app instances.
- Playwright with `context.setOffline`, forced WS close codes, expired token, throttled network: banner appears only when truly offline and clears when back.
- **Soak test on the hosted staging URL:** 30 minutes, 50 simulated users (k6/locust) with WebSocket + API traffic; report reconnect rate, errors, p95, DB connections (must stay under limit), zero false banners in a real browser left open 30 min in a foreground and a background tab.

## Verification (show evidence)
Before/after: DevTools WS close codes and timings; server/proxy logs; DB connection count; screenshots showing no banner while HTTP is healthy; soak-test report; `make lint test build`; updated `docs/TROUBLESHOOTING.md`, `docs/RUNBOOK.md`, `infra/` configs, `.env.example` (all new env vars), `docs/06-SECURITY.md` if tickets/tokens changed.

## Done when
The banner never appears while the site is actually reachable; real offline/server-down shows exactly one calm, accurate message and recovers by itself; realtime degrades to polling instead of erroring; the hosted deployment survives the 30-minute soak with no backend, WebSocket or database connection errors; and the root cause is named in your final message with a regression test guarding it.
