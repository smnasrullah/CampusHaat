# Chat load test (Phase 6)

Run it: `make load-test` (it rebuilds the API image first). Settings: `SOCKETS`, `DURATION_SECONDS`, `SEND_EVERY_MS`. Script: `infra/loadtest/chat.js`.

## What it does
`SOCKETS` signed-in users, chatting in pairs. Each opens one WebSocket through nginx (round robin over **two API workers**, PostgreSQL 16, Redis 7), then sends a typing frame and one message over HTTP every 4 s (15 a minute, under the 30 a minute per-user limit). The partner's socket measures the time from the start of the HTTP request until the message arrives.

## Result, 2026-11-27
Machine: a developer laptop, Docker Desktop with 12 CPUs and 7.6 GiB; load generator, both workers, database and Redis all on it. The table is the run on the finished Phase 6 code (`make load-test`); two earlier runs during development passed too, with delivery p95 of 64 and 83 ms.

| Measure | 100 sockets, 120 s |
|---|---|
| Sockets ready / dropped | 100 of 100 / 0 |
| Messages sent / delivered | 2999 / 2999 (about 24 per second) |
| **Delivery, send → received: p95** | **74 ms** (median 33, p99 132, max 238) |
| `POST /conversations/{id}/messages`: p95 | 74 ms (median 32, p99 132) |
| HTTP errors | 0 |
| WebSocket connect: p95 (all 100 at once) | 477 ms |
| Connect → `ready` frame: p95 (all 100 at once) | 861 ms |

Thresholds in the script (all passed): every socket ready, none dropped, delivery p95 < 1000 ms, HTTP failures < 1 %.

## What it does not show
- Not a capacity limit: only 100 sockets and about 24 messages a second were tried.
- Everything shared one machine with no real network, TLS or the production nginx.
- Photo uploads, search and notification sending were not part of the load.
- Each worker uses one Redis channel for all events, so every worker receives every event. Fine at this size; see `09-ROADMAP-AND-OPEN-DECISIONS.md` before scaling to many workers.
