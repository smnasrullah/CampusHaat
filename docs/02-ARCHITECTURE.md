# Architecture

```mermaid
flowchart LR
  B[Browser<br/>React 19 SPA] -- HTTPS /api/v1 + WS --> N[nginx]
  N --> A[FastAPI<br/>async]
  A --> P[(PostgreSQL 16)]
  A --> R[(Redis<br/>rate limits, counters,<br/>chat pub/sub, presence)]
  W[notifier worker] --> P
  W --> R
  W --> E[SMTP relay<br/>browser push services]
  A --> S[(Private local storage<br/>NID images)]
  A --> M[(Public listing photos<br/>local disk or S3/MinIO)]
```

Layering (backend): `api/routers` (HTTP only) → `services` (business rules, state machines) → `models` (SQLAlchemy). `core` = config/security/db/deps. Routers never contain money or state logic.

## Connection model (Phase 24)

Three separate signals, so a failing piece never looks like a dead site:

| Signal | Source | Shown as |
|---|---|---|
| Browser online | `navigator.onLine` | "You are offline" line |
| API reachable | `lib/serverStatus.ts`: a failed request triggers `GET /api/v1/public/config` pings (5 s timeout). After 8 s without an answer the API is "waking", after 90 s "down" | "Waking up" line, then the full ServerDown page |
| Live socket | `lib/socket.ts`, one per tab (`RealtimeProvider`) | Nothing. When down: polling, and a grey dot in the messenger header |

The socket connects to `VITE_WS_BASE` when it is set (hosts whose HTTP rewrite cannot carry an upgrade, such as
Vercel), otherwise to the page origin. HTTP always stays same-origin. Reconnects use jittered backoff (1 to 30 s),
a fresh ticket each time, at most two refreshes on 4401, and come back within 1.5 s after 1012 (deploy). A missed pong
only counts in a visible tab. Hosting: `infra/hosting-vercel-render.md`. Operations: `docs/RUNBOOK.md`.

## ADRs
| # | Decision | Why | Revisit when |
|---|---|---|---|
| 1 | **PostgreSQL** | transactions + row locks for stock/money, JSONB, `pg_trgm` search, mature | never for this scale |
| 2 | **FastAPI + SQLAlchemy 2 async + Alembic** | typed schemas = free API docs (`/docs`), async WebSocket chat, you asked for Python | — |
| 3 | **Fernet encrypt + HMAC blind index** for PII | NID/phone/email must be *readable* by admin (verify) yet *searchable/unique* without plaintext in DB | add KMS/envelope keys in prod |
| 4 | **argon2id** passwords, **opaque hashed rotating refresh tokens**, 15-min JWT in memory | XSS cannot read refresh token (httpOnly cookie); reuse detection | — |
| 5 | **Pluggable verification methods** (`services/verification/`): `totp` on, `email_otp` built and OFF by default (`VERIFICATION_METHODS`); any ONE enabled method proves identity; **no SMS anywhere** (superseded the 2026-11-27 email link + SMS design, decisions 7/8 in `09`) | free, offline; enabling Gmail codes is configuration only (`ENABLE-EMAIL-OTP.md`) | a phone-ownership proof is wanted (open decision in `09`) |
| 6 | **Explicit order state machine** (`services/order_state.py`) | every transition checked by actor + audited in `order_events` | — |
| 7 | **Manual bKash/Nagad TrxID** + admin verification | no merchant API needed on day 1 | Phase 5: `services/payment_providers/` (manual, bKash, Nagad stub) behind `PAYMENT_MODE_<METHOD>`; manual stays the fallback |
| 8 | **SPA with role-split lazy bundles** | students never download admin code | — |
| 15 | **Generated service worker** (`vite-plugin-pwa`) + imported `push-sw.js`; route-level code splitting; English strings loaded on demand | offline shell and installable app without a hand-written cache; main bundle 182 kB gz | precache grows past ~2 MB |
| 9 | **SQLite in tests / Postgres in prod** | fast tests; `UTCDateTime` decorator keeps tz-aware semantics identical | run CI on Postgres too (Phase 9) |
| 11 | **One WebSocket per tab, fan-out through Redis pub/sub** (`core/realtime.py`); messages are sent over HTTP, the socket carries events | any worker can serve any user; the database stays the truth, so a lost event only means a refetch (`resync`) | one channel per user or Redis Streams when there are many workers |
| 12 | **Search = normalised columns + `pg_trgm` + full text** (`services/search.py`, `search_text.py`) | one Bangla/English normaliser for text and queries, no extra service; SQLite tests use plain `LIKE` | Meilisearch, fed from the same normaliser, if ranking or volume needs it |
| 13 | **Notification outbox + separate worker** (`notification_deliveries`, `scripts/deliver_notifications.py`) | written in the same transaction as the event; retries; no request waits for SMTP or a push service | the scheduler (ADR-14) queues digests and purges; this worker only sends |
| 14 | **APScheduler in its own process** (`scripts/scheduler.py`, one instance) | a handful of timers need no broker or task queue; jobs are idempotent and re-check state, so a missed or double run is harmless | arq / Celery when there is queued work to spread over workers |
| 10 | **`Storage` interface for listing photos** (`core/storage.py`), local or S3 by `STORAGE_BACKEND`; bucket stays private, the API streams files with immutable cache headers | same URLs in every environment, no public bucket policy | put a CDN in front, or redirect to `signed_url`, if image traffic loads the API |
