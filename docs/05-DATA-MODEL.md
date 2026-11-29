# Data model (54 tables)
```mermaid
erDiagram
  users ||--o{ user_roles : has
  users ||--|| profiles : has
  users ||--o{ kyc_submissions : submits
  users ||--o| delivery_profiles : "courier"
  users ||--o{ shops : owns
  users ||--o{ user_sessions : "signed in on"
  user_sessions ||--o{ refresh_tokens : "rotates (family_id = session id)"
  users ||--o{ known_devices : "has used"
  users ||--o{ backup_codes : holds
  users ||--o{ recovery_requests : "lost authenticator"
  pending_registrations }o--|| institutions : "chose"
  institutions }o--|| areas : in
  profiles }o--o| institutions : studies_at
  categories ||--o{ listings : groups
  users ||--o{ listings : sells
  listings ||--o{ order_items : sold_as
  listings ||--o{ listing_images : shows
  orders ||--|{ order_items : has
  orders ||--o{ order_events : logs
  orders ||--o{ delivery_offers : receives
  orders ||--o{ payments : paid_by
  orders ||--o{ refunds : "refunded by"
  users ||--o{ payouts : "paid (weekly)"
  users ||--o| payout_accounts : "gets paid to"
  users ||--o{ ledger_accounts : owns
  ledger_transactions ||--|{ ledger_entries : "balanced lines"
  ledger_accounts ||--o{ ledger_entries : "debited/credited"
  orders ||--o{ ledger_transactions : "money events"
  payments ||--o| ledger_transactions : posts
  payouts ||--o| ledger_transactions : posts
  refunds ||--o{ ledger_transactions : posts
  users ||--o{ orders : "buyer/seller/courier"
  users ||--o{ postings : posts
  postings ||--o{ proposals : receives
  proposals ||--o| contracts : becomes
  contracts ||--o{ milestones : has
  milestones ||--o{ milestone_submissions : "work handed in"
  contracts ||--o{ contract_events : logs
  postings ||--o{ posting_invites : invites
  users ||--o{ saved_searches : saves
  conversations ||--o{ messages : has
  conversations ||--o{ conversation_members : has
  users ||--o{ reviews : writes
  users ||--o{ reports : files
  users ||--o{ notifications : gets
  notifications ||--o{ notification_deliveries : "sent by email / push"
  users ||--o| notification_preferences : sets
  user_sessions ||--o{ push_subscriptions : "this browser"
  users ||--o{ user_blocks : blocks
```
`institutions` carry a `website` and attach to a district or, where the address names one, an upazila/thana; filtering by an area includes everything below it.

Other tables: `areas` (division→district→upazila/thana tree), `cart_items`, `wishlists` (own rows only, addressed by listing id; the cart reserves no stock), `order_meta`, `delivery_rules`, `audit_logs` (append-only: ORM guard and PostgreSQL triggers, migration 0010).

`kyc_submissions` has partial unique indexes on `nid_idx` and on `user_id` over rows that are not rejected: one live submission per NID and per account.
`listing_images` holds `key`, `thumb_key` and `position` (0 = cover, at most 6 per listing); rows and files are removed when the seller deletes (archives) the listing.
Identity (Phase 3, design in `10-IDENTITY-THREAT-MODEL.md`):
- `pending_registrations`: a sign-up that has not proven both email and phone. Its `email_idx`/`phone_idx` are **not** unique (it reserves nothing); deleted 48 h after creation. A `users` row is created only when both are proven, so `users.email_idx`/`phone_idx` stay UNIQUE and every user has `email_verified_at` + `phone_verified_at` (admins created by an admin or `create_admin.py` are vouched for, audited as `auth.identifiers_vouched`).
- `user_sessions`: one per signed-in device; access JWTs carry its id as `sid` and are refused once it is revoked. `refresh_tokens.family_id` is the session id.
- `known_devices`: HMAC of the `ch_device` cookie; a login from a device not listed sends a "new sign-in" email.
- `recovery_requests`: status `started → pending_admin → approved → completed` (or `failed / rejected / cancelled / expired`); stores factor results (booleans only) and hashes of the one-time link tokens.
- `users.totp_pending_secret_enc`: new authenticator secret during re-enrolment, until proven with a code.
- Short-lived state (OTP hashes, attempt counters, cooldowns, rate windows, the daily SMS counter) lives in Redis, not in the database.

Money (Phase 4, flows in `03-WORKFLOWS.md` §6):
- `ledger_accounts` (`code` unique, e.g. `courier_payable:<user id>`), `ledger_transactions` (`event_key` unique, links to the order / payment / payout / refund) and `ledger_entries` (`debit` xor `credit`, both ≥ 0, CHECK constraints). Transactions and entries are **append-only** (ORM guard + PostgreSQL trigger `ledger_append_only`).
- `payments.fee_amount` + `items_amount` = `amount`; `orders.commission_percent` (fixed when the courier is chosen) and `released_at` (held money settled once).
- `payouts`: one row per transfer to a payee (`payee_kind` courier/seller), unique (`method`, `trx_id`); `payout_accounts`: one bKash/Nagad number per user (encrypted, changed only with TOTP).
- `refunds`: `pending_approval → approved → paid` (or `rejected`), `item_refund`, `fee_bearer`, computed `buyer_amount`.
- `trx_ids`: primary key (`method`, `trx_id`) over every TrxID ever accepted or recorded, in or out.
- `payments` (Phase 5, migration 0007): `channel` manual | api; for api: `gateway_ref` (bKash paymentId, unique per method), `gateway_status` (last provider status, or `mismatch` / `completed_after_failure` = needs an admin), `gateway_expires_at`, `gateway_checked_at`. Statuses: `initiated` (api, open checkout) → `verified` | `failed`; `submitted` (manual) → `verified` | `rejected`. `verified_by` NULL on a verified payment = confirmed by the provider API.
- `webhook_events`: one row per accepted provider notification, unique (`provider`, `message_id`) so a replay is a no-op; outcome + payment id only, no payload.
- `idempotency_keys`: unique (`user_id`, `scope`, `key`) with the stored response.

Chat, search and notifications (Phase 6, migration 0008):
- `messages`: `system_code` + `system_params` (translated by the UI; `body` is the English fallback), `attachments` = private storage keys, index (`conversation_id`, `created_at`, `id`). Rows with `is_system` are final (trigger `messages_system_final`).
- `conversation_members.last_read_at` drives unread counts; `visible_from` hides older messages from a member added later.
- `user_blocks`: unique (`blocker_id`, `blocked_id`).
- `listings` / `postings`: `search_title`, `search_doc`, `search_body` (normalised copies, kept by an ORM event; `python -m app.scripts.reindex_search` rebuilds them). GIN: `pg_trgm` on the first two, `to_tsvector('simple', …)` on the third. The database needs a UTF-8 locale or trigrams ignore Bangla (the migration checks).
- `notification_deliveries`: outbox, one row per channel; `pending → sent | skipped | failed`; finished rows are purged after 30 days. `push_subscriptions`: endpoint and keys Fernet-encrypted, unique keyed hash of the endpoint, tied to a login session. `notification_preferences`: JSON switches (missing = on) + digest watermarks.
- Presence and the live fan-out are in Redis only.

Jobs and contracts (Phase 7, migration 0009):
- `users.username`: optional unique public handle (replaces typing user ids to invite someone).
- `posting_invites`: either `user_id` or `email_idx` (blind index) + a Fernet-encrypted masked address; unique per post. Replaces `postings.invited_user_ids` (carried over by the migration).
- `saved_searches`: unique (`user_id`, `name`), the job board filters as JSON.
- `milestones`: `proposed → pending → submitted ⇄ revision_requested → approved → paid` (or `cancelled`); payment record `paid_method`, `paid_trx_id`, `paid_at`, `payment_confirmed_at`. The TrxID is **not** entered in `trx_ids` (the platform handled no money).
- `milestone_submissions`: every hand-in, with `files` = private storage keys + display names. `contract_events`: append-only timeline. `contracts`: `closed_at`, latest dispute and the admin's note.

Money columns are `Numeric(12,2)` (never float). All timestamps are timezone-aware UTC (`UTCDateTime`). Schema source of truth: the migrations in `backend/alembic/versions/`.
