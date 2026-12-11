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
| `DATABASE_URL` | the Supabase **pooler** URL with `postgresql+asyncpg://` | Session pooler, not the direct host (IPv6 only, unreachable from Render). After a deploy `GET /health/db` shows whether it answers |
| `DB_POOLER` | `session` for port 5432, `transaction` for 6543 | 6543 needs prepared statements off (done by the setting) |
| `DB_SSL` | `require` | Supabase requires TLS |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | `3` / `2` | Free-tier connection limits. The API logs the total at start |
| `DB_MAX_CONNECTIONS` | your pooler's client limit (Supabase dashboard, Database settings) | Makes the startup check warn when the pool could exceed it |
| `WEB_CONCURRENCY` | `1` on the free plan (512 MB) | Each worker holds its own pool and memory |
| `EDGE_SECRET` | a random value (`make secrets` prints one) | Proves a request came through Vercel, so its visitor address is believed (below) |
| `CLIENT_IP_HEADER` | `cf-connecting-ip` | Cloudflare (in front of Render) overwrites it: the visitor's address for the live socket |
| `RUN_BACKGROUND_IN_API` | `true` | Scheduler and notifier inside the API (below) |
| `BACKUP_OFFSITE` | `s3` | Daily dump copied to the private bucket under `backups/` (below) |

And in **Vercel** (Project, Settings, Environment Variables, Production and Preview), then redeploy:

| Setting | Value |
|---|---|
| `VITE_WS_BASE` | `wss://campushaat-api.onrender.com` |
| `ORIGIN_SECRET` | the **same** value as `EDGE_SECRET` on Render |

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

### Background work on one web service

The `notifier` and `scheduler` from `docker-compose.yml` run as their own processes there. A single web service has
only the API, so `RUN_BACKGROUND_IN_API=true` runs the same code inside it (`backend/app/core/background.py`):
- notification delivery: push and email;
- the timed jobs in `app/services/scheduled.py`:
  - the NID-deadline sweep;
  - order auto-completion;
  - expiry of unpaid orders;
  - courier auto-off;
  - expiry of unfinished registrations;
  - payment-gateway polling;
  - the message digest;
  - purges;
  - the daily backup.

On start (and on every wake) each job runs once after 30 s, then on its timer. The log shows
`background: scheduler running in the API process`, and one `job=… status=ok` line per run.

What this does **not** fix: while a free instance sleeps, nothing runs. Jobs catch up when it wakes (each runs once,
then on its timer), but a payment or a deadline can wait up to the length of the sleep. Keep it awake with the uptime
monitor above, or move to an always-on instance.

### Backups that survive the instance

A free instance's disk is wiped on every deploy, restart and sleep, so a dump kept there is lost. With
`BACKUP_OFFSITE=s3` the daily dump is uploaded to the private bucket (`S3_BUCKET`) as
`backups/campushaat-YYYYMMDD.dump`, and copies older than `BACKUP_KEEP_DAYS` are deleted there. An instance that wakes
with an empty disk checks for today's copy first, so it dumps once a day, not once per wake.

- The bucket stays private: the API's media route serves only `listings/…` and `avatars/…` keys. Turn on the bucket's
  default encryption at your provider.
- `pg_dump` needs a session connection: the Supabase pooler on **5432** (session mode) works; **6543** (transaction
  mode) does not.
- The image's `pg_dump` is 17 (Debian trixie). It refuses to dump a newer server: if Supabase moves to Postgres 18,
  the log says `pg_dump failed … server version mismatch`, and the base image needs the newer client.
- Restore (on your machine): download the file, then
  `pg_restore --no-owner --dbname "<direct connection URL>" campushaat-YYYYMMDD.dump`.
- Encryption keys are not in the dump (`ENCRYPTION_KEY`, `MESSAGE_MASTER_KEYS`, `HMAC_KEY`): keep them in a password
  manager, apart from the backups. Without them a restored database cannot be read.

### NID photos that survive the instance

With `STORAGE_BACKEND=s3` the NID photos a delivery or shop account submits go to the same private bucket under
`kyc/<account>/<random>.<ext>`. Only the admin NID screen can open them: it streams each one with `no-store` and
writes an audit row first. With `STORAGE_BACKEND=local` they sit in `STORAGE_DIR/kyc` on the instance disk, which a
free instance wipes, so **set `STORAGE_BACKEND=s3` on Render**, together with every `S3_*` variable below.

### Photo storage settings on Render

Listing photos, profile photos, chat photos, NID photos and backups all go to one private bucket. On Render set,
under exactly these names (the API reads no other spelling):

| Variable | Value |
|---|---|
| `STORAGE_BACKEND` | `s3` |
| `S3_BUCKET` | the bucket's name only (not a URL) |
| `S3_ENDPOINT_URL` | empty for AWS; R2: `https://<account-id>.r2.cloudflarestorage.com`; Supabase: `https://<project>.supabase.co/storage/v1/s3`; Backblaze: `https://s3.<region>.backblazeb2.com` |
| `S3_REGION` | AWS / Backblaze: the bucket's region; R2: `auto`; Supabase: the project's region (e.g. `ap-southeast-2`) |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | the provider's S3 access key pair (read, write, delete on this bucket) |

On start the log shows `storage=s3 bucket=<name> endpoint=<host> region=<region>` and then `storage self-test ok`.
If anything is wrong the deploy fails instead of going live with broken photos:

- `STORAGE_BACKEND=s3 needs S3_BUCKET`: the variable is missing, empty or spelled differently.
- `storage self-test write failed: ClientError(AccessDenied | NoSuchBucket | SignatureDoesNotMatch | InvalidAccessKeyId)`:
  wrong key pair, bucket name, region or endpoint. `EndpointConnectionError`: wrong `S3_ENDPOINT_URL`.

Photos uploaded while `STORAGE_BACKEND` was `local` were written to the wiped disk and cannot be recovered; the listings
still point at them, so their owners need to upload them again.

- Photos submitted before this change were written to the old disk and are gone. In the admin NID screen they show
  "file not found". Reject those submissions with a reason asking for a new upload; the account can then submit again.
- Nothing to migrate on a machine with a lasting disk: local storage keeps the same folder.

## Keep web and API on the same commit

Vercel builds `main`. Render auto-deploys `feat/verification-methods`. Today both happen to run the same commit, but
the next push to either branch puts a frontend and an API from different code in front of users. After this branch
merges, set Render's auto-deploy branch to **`main`**. Both then deploy from every merge, and the API's migrations run
before it serves.

## Each visitor's own address (rate limits, admin allowlist, audit log)

Behind two proxies the API used to see only the proxy's address, so every user shared one rate-limit bucket. Now:

| Path | How the visitor's address is known |
|---|---|
| Browser → Vercel → Render (HTTP) | Vercel adds `x-origin-secret: $ORIGIN_SECRET` to every `/api` request (`frontend/vercel.json`, a routes transform; `set` replaces anything a visitor sends) and writes the visitor's address in `x-vercel-forwarded-for`. The API believes that header **only** when the secret equals `EDGE_SECRET` |
| Browser → Render (the live socket) | Cloudflare, in front of every Render service, overwrites `cf-connecting-ip` (`CLIENT_IP_HEADER`) |
| Neither set, or a value that is not an address | The old behaviour: the proxy's address |

Check it after deploying: sign in, then open **Settings, Sessions**. The session shows your own public address, not a
`10.x` or Vercel address. Rotate the secret by setting the new value in both places, Render first (a short window of
shared buckets, nothing worse).
