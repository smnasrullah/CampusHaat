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

## Result, 2026-12-06 (Phase 19-2 messenger)
Same machine and setup. What changed in the path: bodies are encrypted (AES-256-GCM) and numbered (`seq`), each socket first fetches a single-use ticket over HTTP, and the pairs' chats are accepted message requests (`cluster/load_users.py`).

| Measure | 100 sockets, 120 s |
|---|---|
| Sockets ready / dropped | 100 of 100 / 0 |
| Messages sent / delivered | 3000 / 3000 (about 24 per second) |
| **Delivery, send → received: p95** | **86 ms** (median 42, p99 142, max 416) |
| `POST /conversations/{id}/messages` and ticket: p95 | 119 ms (median 44, p99 427) |
| HTTP errors | 0 |
| WebSocket connect: p95 (all 100 at once) | 360 ms |
| Ticket + connect → `ready`: p95 (all 100 at once) | 1.59 s (was 861 ms without the ticket request) |

A first run the same day, while a 36-minute test suite and a frontend build ran on the same laptop, gave delivery p95 4.8 s: on a shared machine the numbers mean nothing.

`make load-ws` is a quicker in-process check (one API, SQLite, `tests/test_load_ws.py`): every chat sends at the same instant, so the end-to-end time is bound by SQLite's single writer (p95 about 3.8 s for 50 simultaneous sends); the live fan-out after the commit is under 1 ms. Use it to catch a broken socket path, not to judge speed.

## What it does not show
- Not a capacity limit: only 100 sockets and about 24 messages a second were tried.
- Everything shared one machine with no real network, TLS or the production nginx.
- Photo uploads, search and notification sending were not part of the load.
- Each worker uses one Redis channel for all events, so every worker receives every event. Fine at this size; see `09-ROADMAP-AND-OPEN-DECISIONS.md` before scaling to many workers.
