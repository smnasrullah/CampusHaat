# infra/
`loadtest/`: nginx config and k6 script used by `docker-compose.chattest.yml` (two-worker chat test and load test). Production notes live in `prompts/phase-11-deploy.md`. Files here: `docker-compose.yml` and the Dockerfiles at the repo root/backend/frontend are the starting point; add Caddy/nginx TLS config, backup scripts and the runbook here during Phase 11.
