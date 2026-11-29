# Phase 11 — Production deployment, backups, monitoring
**Model:** Sonnet 5.5

## Role
DevOps engineer.

## Goal
Deploy to a Bangladesh-friendly host with HTTPS, backups, monitoring and a rollback plan.

## Technology
Docker Compose on a VPS (or a managed platform of your choice), Caddy or nginx + Let's Encrypt, Postgres 16 with pgBackRest/`pg_dump` to object storage, Redis, MinIO/S3, Sentry, Prometheus/Grafana or a hosted equivalent, Cloudflare.

## Instructions
1. Production compose/Helm: separate `api`, `worker/scheduler`, `web`, `db`, `redis`; non-root containers; read-only FS where possible; resource limits; healthchecks; `ENV=production`, `COOKIE_SECURE=true`, `/docs` disabled (already).
2. Secrets via the host's secret manager or Docker secrets, never in the image. Document where `ENCRYPTION_KEY`/`HMAC_KEY` are backed up (two offline copies).
3. TLS, HSTS, strict CSP at the proxy; WAF/rate limits at Cloudflare; trust only the proxy's `X-Forwarded-For`.
4. Backups: nightly encrypted DB dump + continuous WAL if possible, weekly restore test (script + log). NID images bucket versioned + encrypted.
5. Observability: structured JSON logs (no PII), Sentry with scrubbing, uptime check, alerts for 5xx rate, queue lag, failed payouts, KYC queue age.
6. Zero-downtime migrations (expand/contract), a documented rollback, a runbook (`docs/RUNBOOK.md`): admin lockout, key loss, DB restore, incident response.
7. Staging environment identical to prod; smoke-test script after each deploy.

## Done when
Staging URL serves the app over HTTPS; restore-from-backup drill succeeded and is logged; runbook committed.
