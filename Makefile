.PHONY: secrets install db-up storage-up migrate seed admin api web dev doctor notify scheduler test test-pg chat-test load-test load-ws e2e e2e-visual e2e-stack lint build zip rotate-key
# the project's virtualenv when it exists (`make install` creates it), so nothing has to be activated first
ifeq ($(OS),Windows_NT)
VENV_PY := backend/.venv/Scripts/python.exe
else
VENV_PY := backend/.venv/bin/python
endif
PY = $(if $(wildcard $(VENV_PY)),"$(CURDIR)/$(VENV_PY)",python)

secrets:        ## print fresh secrets to paste into .env
	cd backend && $(PY) -m app.scripts.gen_secrets
install:
	cd backend && python -m venv .venv
	cd backend && "$(CURDIR)/$(VENV_PY)" -m pip install -r requirements.txt
	cd frontend && npm install
	cd e2e && npm ci && npx playwright install chromium
db-up:          ## Postgres + Redis for host-run commands
	node scripts/need-docker.mjs
	docker compose up -d --wait db redis
rotate-key:     ## re-encrypt PII with the newest key in ENCRYPTION_KEYS (see docs/06-SECURITY.md); add ARGS=--dry-run first
	cd backend && $(PY) -m app.scripts.rotate_encryption_key $(ARGS)
storage-up:     ## MinIO (S3 API on :9000, console on :9001); needs S3_ACCESS_KEY / S3_SECRET_KEY in .env
	docker compose --profile dev up -d minio minio-init
migrate:
	cd backend && $(PY) -m alembic upgrade head
seed:           ## all BD universities/medical colleges, divisions/districts, categories
	cd backend && $(PY) -m app.seed.seed
admin:          ## needs ADMIN_EMAIL and ADMIN_PHONE in .env
	cd backend && $(PY) -m app.scripts.create_admin
api:
	cd backend && $(PY) -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --ws-max-size 65536
dev: db-up migrate seed  ## everything for local work: database, migrations, reference data, then API + web together
	node scripts/dev.mjs
doctor:         ## why is the site empty or broken? .env, secrets, database, migrations, data, API, proxy. ARGS="--api ... --web ..."
	cd backend && $(PY) -m app.scripts.doctor $(ARGS)
notify:         ## notification worker (emails, browser push, message digests); the compose "notifier" service does this
	cd backend && $(PY) -m app.scripts.deliver_notifications --loop
CLUSTER = docker compose -f docker-compose.chattest.yml
# built on its own line: a failed build stops make instead of testing an old image. Plain `docker build`, because
# `compose build` refuses to run from a Windows shell whose drive letter is lower case ("additional privileges").
CLUSTER_IMAGE = docker build -q -t campushaat-api:cluster ./backend
chat-test:      ## two API workers + Redis on a THROWAWAY database: the chat must work across them
	$(CLUSTER_IMAGE)
	$(CLUSTER) --profile test run --rm tester; s=$$?; $(CLUSTER) --profile test down -v; exit $$s
load-ws:        ## 100 sockets against one in-process API on the throwaway test DB, prints p50/p95 (quick; make load-test is the real one)
	cd backend && $(PY) -m pytest -q -s -m load tests/test_load_ws.py
load-test:      ## k6: SOCKETS=100 concurrent chat sockets against two workers, prints p95 (docs/11-LOAD-TEST.md)
	$(CLUSTER_IMAGE)
	$(CLUSTER) --profile load run --rm k6; s=$$?; $(CLUSTER) --profile load down -v; exit $$s
# browser tests (docs/12-TESTING-AND-CI.md) on a THROWAWAY Postgres (port 55433), removed afterwards.
# ARGS go to Playwright: make e2e ARGS=c-delivery    make e2e-visual ARGS=--update-snapshots
E2E_PG = docker run -d --rm --name ch-e2e-pg -e POSTGRES_USER=t -e POSTGRES_PASSWORD=t -e POSTGRES_DB=campushaat_e2e -p 127.0.0.1:55433:5432 postgres:16-alpine 	&& until docker exec ch-e2e-pg pg_isready -h 127.0.0.1 -U t >/dev/null 2>&1; do sleep 1; done
E2E_RUN = cd e2e && E2E_DATABASE_URL=postgresql+asyncpg://t:t@localhost:55433/campushaat_e2e
e2e:
	$(E2E_PG)
	$(E2E_RUN) npm test -- $(ARGS); s=$$?; docker stop ch-e2e-pg >/dev/null; exit $$s
e2e-visual:     ## screenshots of the four consoles, rendered in the Playwright Linux image
	$(E2E_PG)
	$(E2E_RUN) npm run visual:docker -- $(ARGS); s=$$?; docker stop ch-e2e-pg >/dev/null; exit $$s
e2e-stack:      ## the nightly run: the whole flow against a fresh docker compose stack
	cd e2e && node scripts/stack.mjs $(ARGS)
scheduler:      ## timed jobs (the compose "scheduler" service does this); ARGS=--once runs each job once and exits
	cd backend && $(PY) -m app.scripts.scheduler $(ARGS)
web:
	cd frontend && npm run dev
test:
	cd backend && $(PY) -m pytest -q
	cd frontend && npm test
test-pg:        ## whole suite + money concurrency tests on a THROWAWAY Postgres container (port 55432), removed afterwards
	docker run -d --rm --name ch-test-pg -e POSTGRES_USER=t -e POSTGRES_PASSWORD=t -e POSTGRES_DB=ttest -p 55432:5432 postgres:16-alpine
	until docker exec ch-test-pg pg_isready -U t >/dev/null 2>&1; do sleep 1; done
	cd backend && TEST_DATABASE_URL=postgresql+asyncpg://t:t@localhost:55432/ttest $(PY) -m pytest -q; s=$$?; docker stop ch-test-pg >/dev/null; exit $$s
lint:
	cd backend && $(PY) -m ruff check . && cd ../frontend && npx tsc --noEmit && npm run i18n && npm run credits && cd ../e2e && npm run typecheck
build:
	cd frontend && npm run build
