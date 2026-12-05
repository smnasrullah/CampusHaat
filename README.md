# CampusHaat

Marketplace (new/used books & instruments) + Upwork-style jobs for every Bangladeshi university and medical college. Roles: **user · shop · delivery · admin**. Bangla/English, dark/light, role-specific UI.

## Quick start
```bash
cp .env.example .env            # then fill secrets:  make secrets
make install
make db-up migrate seed         # PostgreSQL in Docker; seeds universities/medical colleges/districts/categories
# set ADMIN_EMAIL and ADMIN_PHONE in .env, then:
make admin                      # prints a one-time password; first login forces a password change + Google Authenticator setup
make dev                        # database, migrations, seed, then API + web in one terminal (Ctrl+C stops both)
# or one terminal each:  make api (http://127.0.0.1:8000/docs)   make web (http://localhost:5173)
make doctor                     # sign-up or lists failing? checks .env, secrets, database, migrations, data, API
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

## Status
Backend and frontend pass their automated checks; the main pipelines are driven in real browsers (`docs/12-TESTING-AND-CI.md`), and several features are deliberately left for later phases (see `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`).
