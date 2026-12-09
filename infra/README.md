# infra/

How CampusHaat is hosted, as files that can be read and copied. Secrets never go here.

| File | What it is for |
|---|---|
| [hosting-vercel-render.md](hosting-vercel-render.md) | The current hosted setup: web on Vercel, API on Render, Postgres on Supabase, Redis on Upstash. Settings checklist, the free-plan limits, and how to keep both on the same commit |
| [nginx-websocket.conf](nginx-websocket.conf) | The `location` block any nginx in front of the API needs so the live socket stays open |
| [cloudflare.md](cloudflare.md) | Cloudflare in front: WebSockets on, `/api` never cached |
| `loadtest/` | nginx config and k6 script for `docker-compose.chattest.yml` (two-worker chat test and load test, `docs/11-LOAD-TEST.md`) |

The single-server Compose deployment (`docker-compose.yml`, `frontend/nginx.conf`) already passes the WebSocket upgrade
on, so it needs none of this. Runbook: `docs/RUNBOOK.md`. Symptoms and fixes: `docs/TROUBLESHOOTING.md`.
