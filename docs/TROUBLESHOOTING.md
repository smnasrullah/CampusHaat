# Troubleshooting

Start here, from the repository root:

```
make doctor
```

It checks `.env`, the secrets, the database, the migrations, the reference data, the API and the web proxy, and says what
to do for each failed line. It prints no secrets. For the Compose stack add the web address: `make doctor ARGS="--web http://localhost:8080"`.

To start everything for local work (database, migrations, reference data, API, web): `make dev`.

## "Cannot reach the server" / nothing loads

| Symptom | Cause | Command |
|---|---|---|
| Pages open but have no data; every `/api` request is **502**; the "Cannot reach the server" screen | Only the web server is running (`make web`), no API. The web terminal says "The API does not answer at …" | `make dev` |
| The same, after a reboot; `docker` says `failed to connect to the docker API` | Docker Desktop is not running, so there is no database | Start Docker Desktop, then `make dev` |
| `localhost:8080` answers 502; `docker compose ps` shows `api … Restarting`; logs end with `Can't locate revision identified by '00NN'` | The API image is older than the database (the database was migrated from newer code) | `docker compose up -d --build` |
| `make doctor`: `the database is at migration X but this code needs Y` | Migrations not applied after a pull | back up (below), then `make migrate` |
| `make doctor`: `database reachable … ConnectionRefusedError` | PostgreSQL is not running | `make db-up` |
| `database reachable … InvalidPasswordError` | `POSTGRES_PASSWORD` and the password inside `DATABASE_URL` differ, or `.env` changed after the volume was made (the volume keeps its first password) | make the two match the volume's password. Do **not** delete the volume |
| Not sure the database can be reached at all | Wrong URL, password or host | `cd backend && python -m app.scripts.check_db` names the failing step and what to do |
| API exits at start: `Secrets are not usable: …` | A key in `.env` is malformed; the message names it | fix the value. See the warning below before running `make secrets` |
| API exits at start: `Not ready for production, set: …` | `ENV=production` with development settings | set what the message lists, or `ENV=development` on your own machine |
| API exits at start: `SettingsError` / `error parsing value for field "cors_origins"` | List and dict settings are JSON | `CORS_ORIGINS=["http://localhost:5173"]` |
| API exits: `address already in use` / `WinError 10013` | Port 8000 is taken | Windows: `netstat -ano \| findstr :8000`; Linux/macOS: `ss -ltnp \| grep 8000`. Stop that process |
| Web opens on 5174 instead of 5173, or `localhost:5173` shows another site | Port 5173 is taken, often by another project's container that starts with Docker (`docker ps`) | use the address Vite prints, or stop that container |
| API is on another host or port | The proxy target is `http://127.0.0.1:8000` | set `VITE_API_TARGET` |
| University list empty, sign-up impossible | Reference data not seeded | `make seed` |
| Signed out on every reload on `http://` | `COOKIE_SECURE=true` without HTTPS | `COOKIE_SECURE=false` for local work |
| A message with a reference id | The API answered 500 | find `request_id=<id>` in the API terminal, or `docker compose logs api \| grep <id>` |
| Import errors after a pull | New dependencies | `make install` |

## The yellow line: "Reconnecting…" (old) / "The server is waking up…"

| Symptom | Cause | Fix |
|---|---|---|
| Hosted site: chat updates only every few seconds, the messenger header shows a grey "Live updates paused" dot; in DevTools, Network, WS, `/api/v1/ws` fails with **404** | The socket goes to the page host, and Vercel's `/api` rewrite cannot pass a WebSocket on | Set `VITE_WS_BASE=wss://<api-host>` in Vercel and redeploy (`infra/hosting-vercel-render.md`) |
| The same, the socket goes to the API host but closes at once with **4403** | The site's address is not in the API's `CORS_ORIGINS` (the socket's Origin check) | Add the exact origin (`https://…`, no trailing slash) |
| The socket closes with **1013** again and again | Redis pub/sub is down; `/health/realtime` answers 503 | Check `REDIS_URL` and the Redis provider; chat polls meanwhile |
| "The server is waking up…" for 30 to 60 s after the site was quiet | Render's free plan sleeps after about 15 min | Expected on the free plan. An uptime monitor on `/health` every 10 min reduces it; an always-on instance ends it |
| "Reconnecting…" on screen while pages load fine | A build from before Phase 24: the line followed the socket | Deploy the current web build |
| Signed out after the server woke up | A build from before Phase 24 | Deploy the current web build: a refresh nobody answered is now asked again |
| Emails link to another `*.vercel.app` address | `FRONTEND_BASE_URL` is not the site's address; the API warns at start and `make doctor` reports it | Set it to the address users open |

## Photos do not show (grey boxes instead of listing photos)

Open one photo's address (`/api/v1/media/listings/…webp`) in a new tab and read the status:

| Status / log | Cause | Fix |
|---|---|---|
| **500**, log: `RuntimeError: STORAGE_BACKEND=s3 needs S3_BUCKET` | `STORAGE_BACKEND=s3` without a bucket name (a build from before Phase 25 started anyway) | Set every `S3_*` variable (`infra/hosting-vercel-render.md`, "Photo storage settings"); current builds refuse to start instead |
| Deploy fails: `storage self-test … failed: ClientError(AccessDenied / NoSuchBucket / SignatureDoesNotMatch)` | Bucket name, region, endpoint or key pair is wrong | Fix the variable named; the log line `storage=s3 bucket=… endpoint=…` shows what the API read |
| **404** `file_not_found` with `storage=s3` in the start log | The listing points at a file that is not in the bucket: it was uploaded while `STORAGE_BACKEND=local` on a wiped disk | Cannot be recovered; the owner uploads the photo again |
| **404** with `storage=local` on Render | The disk was wiped by a deploy, restart or sleep | Switch to `STORAGE_BACKEND=s3` |

## Secrets: do not regenerate blindly

Changing `ENCRYPTION_KEY`, `HMAC_KEY` or `MESSAGE_MASTER_KEYS` makes stored data (phone, email, NID, chats) unreadable.
Use `make secrets` only for a database with nothing worth keeping; otherwise restore the old values, or rotate as
described in [06-SECURITY.md](06-SECURITY.md).

## Back up before touching the database

```
docker compose exec -T db pg_dump -U campushaat -d campushaat -Fc > backups/before-change.dump
```

Run it from Git Bash or a Linux / macOS shell: Windows PowerShell's `>` corrupts binary output.

## Deployed server

`curl -s http://<api>/health` (the process answers), `/health/ready` (database, migrations, reference data; 503 with
the failing check) and `/health/realtime` (Redis for live chat). What each log line means: `docs/RUNBOOK.md`. Behind the Compose web server these are inside the network:
`docker compose exec api python -c "import urllib.request as u; print(u.urlopen('http://127.0.0.1:8000/health/ready').read())"`.
Then `docker compose ps`, `docker compose logs --tail=100 api db web`, and `df -h` for a full disk.
