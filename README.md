# CampusHaat

Marketplace (new/used books & instruments) + Upwork-style jobs for every Bangladeshi university and medical college. Four account types: **user · delivery · shop · admin**. There is no role to choose and no workspace switcher: each type has its own sign-up, sign-in and console (`/join` lists them), and the same Gmail and phone may hold one account of each type (with its own password and authenticator). Only delivery and shop accounts verify a NID. Everyone can message everyone (Messenger-style, encrypted at rest). Bangla/English, dark/light.

## Quick start
```bash
cp .env.example .env            # then fill secrets:  make secrets (SECRET_KEY, HMAC_KEY, ENCRYPTION_KEY and MESSAGE_MASTER_KEYS for the chat; back them up)
make install
make db-up migrate seed         # PostgreSQL in Docker; seeds universities/medical colleges/districts/categories
# set ADMIN_EMAIL and ADMIN_PHONE in .env, then:
make admin                      # prints a one-time password; first login forces a password change + Google Authenticator setup
make dev                        # database, migrations, seed, then API + web in one terminal (Ctrl+C stops both)
# or one terminal each:  make api (http://127.0.0.1:8000/docs)   make web (http://localhost:5173)
make doctor                     # nothing loads, or sign-up fails? checks .env, secrets, chat keys, database, migrations, data, API (docs/TROUBLESHOOTING.md)
make notify                     # notification emails, browser push, message digests (a worker; leave it running)
make scheduler                  # timed jobs and the daily backup (leave it running; needs pg_dump on PATH for backups)
make test lint build
make chat-test load-test        # two API workers + Redis on a throwaway database (Docker)
make e2e e2e-visual e2e-stack   # browser tests on throwaway databases (Docker): docs/12-TESTING-AND-CI.md
```
The make targets use `backend/.venv` when it exists; nothing has to be activated. The web server forwards `/api` to `http://127.0.0.1:8000`; set `VITE_API_TARGET` to use another API. If port 5173 is taken, Vite prints the port it chose instead.

Everything in one container set: `docker compose up --build` → http://localhost:8080 (run `docker compose exec api python -m app.scripts.create_admin` for the admin). After pulling changes use `docker compose up -d --build`: an old image does not know newer migrations. Readiness (database reachable, reference data seeded): `GET /health/ready` on the API.

## What to read
`docs/00-OVERVIEW.md` → workflows with diagrams → `prompts/README.md` (how to build the rest with Claude Code). `CLAUDE.md` is the permanent instruction file Claude Code loads automatically.

## Settings worth knowing
`MESSAGE_MASTER_KEYS` wraps the chat keys (production refuses to start without it; rotation: `docs/06-SECURITY.md`). `FEEDBACK_FORM_URL` is the address behind the footer's "Google Form" link (empty hides it). The full list is `.env.example`.

## Status
Backend and frontend pass their automated checks; the main pipelines are driven in real browsers (`docs/12-TESTING-AND-CI.md`), and several features are deliberately left for later phases (see `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`).
