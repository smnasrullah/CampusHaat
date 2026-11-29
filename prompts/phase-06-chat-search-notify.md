# Phase 6 — Realtime chat at scale, search, notifications
**Model:** Sonnet 5.5

## Role
Backend engineer for realtime and search.

## Goal
Chat works with several API workers; search is fast and typo-tolerant in Bangla and English; users get notified.

## Technology
Redis pub/sub, FastAPI WebSocket, PostgreSQL `pg_trgm` + full-text (upgrade path: Meilisearch), Web Push or FCM, email via provider from Phase 3.

## Instructions
1. WebSocket hub backed by Redis pub/sub; presence/typing; unread counts; message pagination; attachment support reusing Phase 2 storage; block/report from chat; max message rate per user.
2. Auto-created chats: order chat (buyer/seller/courier after assignment), contract chat. System messages are non-editable.
3. Search: `pg_trgm` GIN indexes on listing title/author/isbn/course_code and postings; unaccented + Bangla-friendly normalisation; filters (university, district, price, condition, category); sorting; **no N+1 queries** (add a test that counts queries).
4. Notifications: persist (exists) + email + browser push for: new offer, offer selected, fee verified, delivered, new message (digest, not spam), KYC result. Per-user preferences page.
5. Load test chat with k6/locust (100 concurrent sockets) and report p95.

## Done when
Two API workers + Redis pass the chat test in docker-compose; search tests green; preferences UI done in bn+en.
