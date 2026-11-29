# Phase 0 — Bootstrap, run, verify what exists
**Model:** Sonnet 5.5

## Role
You are a senior full-stack engineer taking over an existing FastAPI + React codebase (CampusHaat). You verify before you change.

## Goal
Get the project running locally from a clean checkout and prove the existing pipelines work, without changing behaviour.

## Technology
Python 3.12, FastAPI, SQLAlchemy 2 async, Alembic, PostgreSQL 16 (Docker), Node 22, Vite, React 19, TypeScript.

## Instructions
1. Read `CLAUDE.md`, `docs/00-OVERVIEW.md`, `docs/02-ARCHITECTURE.md`, `docs/03-WORKFLOWS.md`.
2. `cp .env.example .env`; run `make secrets` and fill SECRET_KEY / HMAC_KEY / ENCRYPTION_KEY and POSTGRES_PASSWORD (same password inside DATABASE_URL). Never commit `.env`.
3. `make install`, `make db-up`, `make migrate`, `make seed`. Report how many institutions/areas/categories were seeded.
4. Set ADMIN_EMAIL and ADMIN_PHONE in `.env`, run `make admin`; tell me to save the one-time password it prints.
5. Run `make test lint build`. Fix only genuine environment problems; if a test fails, stop and explain why.
6. Start `make api` and `make web`. Using the Playwright MCP / webapp-testing skill, click through: register → scan TOTP (compute the code with pyotp in a script) → submit NID → log in as admin → approve. Take screenshots of each role's console at 390px and 1280px width, in bn+dark and en+light.
7. Write `docs/BOOTSTRAP-REPORT.md`: what worked, what broke, every UI bug you saw (with screenshot paths). Do NOT fix UI bugs yet — list them.

## Done when
Tests/lint/build output pasted; the click-through completes or the failing step is documented; the bug list exists.
