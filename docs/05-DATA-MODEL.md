# Data model (60 tables)
```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ kyc_submissions : "submits (delivery / shop)"
  users ||--o| delivery_profiles : "1:1 when account_type = delivery"
  users ||--o| shops : "1:1 when account_type = shop"
  users ||--o{ user_sessions : "signed in on"
  user_sessions ||--o{ refresh_tokens : "rotates (family_id = session id)"
  users ||--o{ known_devices : "has used"
  users ||--o{ backup_codes : holds
  users ||--o{ recovery_requests : "lost authenticator"
  users ||--o{ user_verification_methods : "enrolled methods"
  users ||--o{ email_otps : "codes mailed"
  pending_registrations ||--o{ email_otps : "sign-up codes"
  users ||--o{ email_claims : "address claimed from"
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
  conversations ||--o{ conversation_keys : "wrapped data keys"
  messages ||--o{ message_revisions : "text before edits"
  conversations ||--o{ support_notes : "admins' internal notes"
  messages ||--o| messages : "reply_to"
  reports ||--o{ report_messages : covers
  messages ||--o{ report_messages : "reported in"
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

Account types (Phase 19, migration 0012): `users.account_type` (`user` / `delivery` / `shop` / `admin`) replaces the dropped
`user_roles` table. `users` has unique indexes `uq_users_type_email (account_type, email_idx)` and
`uq_users_type_phone (account_type, phone_idx)` instead of global ones: the same Gmail / phone may hold one account per
type. `delivery_profiles` and `shops` carry the admin's decision: `approval_status` (`pending` / `approved` / `rejected` /
`suspended`), `approved_by`, `approved_at`, `reject_reason`. `pending_registrations.account_type` and `details_enc` (the
delivery / shop sign-up details, Fernet JSON; the courier address is admin-only data) were added; `profession` and
`institution_id` became nullable there and on `profiles` (only `user` accounts have them).

Migration `0019` (Phase 23-2) added to `delivery_profiles`: `work_days` (JSON, 0 = Monday, empty = every day), `work_start` /
`work_end` ("HH:MM", Bangladesh time, end before start = past midnight) and `last_active_at`.

`kyc_submissions` (delivery and shop accounts only) carries `account_type` and has partial unique indexes on
`(account_type, nid_idx)` and on `user_id` over rows that are not rejected: one live submission per NID per account type
(the same person may back a delivery AND a shop account) and one per account.
`listing_images` holds `key`, `thumb_key` and `position` (0 = cover, at most 6 per listing); rows and files are removed 30 days after the seller deletes (archives) the listing.

Listing management (migration 0017): `listings.status` is `draft | active | paused | sold | archived | removed`; `sold_marked_at` (the seller said sold, so a cancelled order does not put it back on sale), `archived_at` / `archived_from` (restore), `removed_reason` (admin takedown), `view_count`, and a `quantity >= 0` check. `listing_view_days` holds one keyed hash per visitor, listing and day, deleted after a day or two. Rules: `services/listings.py`.
Identity (Phase 3, design in `10-IDENTITY-THREAT-MODEL.md`):
- `pending_registrations`: a sign-up that has not been proven by ONE enabled method. Its `email_idx`/`phone_idx` are **not** unique (it reserves nothing); deleted 48 h after creation. A `users` row is created only when the method is proven, so `(account_type, email_idx)` / `(account_type, phone_idx)` stay UNIQUE. New columns (migration 0011): `totp_secret_enc` (the authenticator secret chosen at sign-up, Fernet) and `verify_method` (`totp` / `email_otp`). `email_token_*` and `phone_verified_at` are dead columns kept for the additive migration (drop: roadmap).
- `users.verified_via` (`totp` / `email_otp` / NULL for admins vouched for by the operator, audited as `auth.identifiers_vouched`): how the account was first proven; kept as history after a method reset. `users.email_verified_at` is set only by a Gmail code (sign-up by Gmail code, enrolling Gmail OTP later) and stays NULL for authenticator sign-ups; `users.phone_verified_at` is never set (the phone is not verified). `users.status` has `pending_verify` (renamed from `pending_2fa`), see `03-WORKFLOWS.md` section 2.
- `user_verification_methods`: one row per (`user_id`, `method`), unique; `enrolled_at`, `last_used_at`, `disabled_at` (set by removal or an admin reset; a switched-off method is not deleted). The authenticator's secret and replay step stay in `users.totp_*`.
- `email_otps`: one mailed code. Exactly one subject, enforced by a CHECK: `user_id` (existing account) XOR `pending_registration_id` (sign-up, no users row yet). `subject_idx` = blind index of the address (limits and lookup), `purpose` (`signup`, `login`, `password_reset`, `sensitive_action`, `enrol`, `email_claim`), `code_hash` (HMAC of purpose + row id + code), `expires_at`, `attempts`, `consumed_at`, `ip`. A new code consumes every older live code of the same subject and purpose.
- `email_claims`: `email_idx`, `email_enc` (the claimant's typed address, for the outcome mail), `target_user_id` (the account holding it), `status` (`pending_admin → approved | rejected`), `reviewed_by/at`, `reject_reason`, `ip`. One open claim per address is enforced in code only (a partial unique index needs a migration: roadmap).
- `user_sessions`: one per signed-in device; access JWTs carry its id as `sid` and are refused once it is revoked. `refresh_tokens.family_id` is the session id.
- `known_devices`: HMAC of the `ch_device` cookie; a login from a device not listed sends a "new sign-in" email.
- `recovery_requests`: status `started → pending_admin → approved → completed` (or `failed / rejected / cancelled / expired`); stores factor results (booleans only) and hashes of the one-time tokens: the mailed link (`email_token_hash`, only when Gmail OTP is on) or, with it off, `requester_token_hash` (unique; the key handed to the requester in the response).
- `users.totp_pending_secret_enc`: new authenticator secret during re-enrolment, until proven with a code.
- Short-lived state (rate windows, authenticator-attempt counters, Gmail-code cooldowns and the per-address daily mail counter) lives in Redis (memory in tests/dev), not in the database. Gmail codes themselves are rows in `email_otps`. There is no SMS state anywhere.

Money (Phase 4, flows in `03-WORKFLOWS.md` §6):
- `ledger_accounts` (`code` unique, e.g. `courier_payable:<user id>`), `ledger_transactions` (`event_key` unique, links to the order / payment / payout / refund) and `ledger_entries` (`debit` xor `credit`, both ≥ 0, CHECK constraints). Transactions and entries are **append-only** (ORM guard + PostgreSQL trigger `ledger_append_only`).
- `payments.fee_amount` + `items_amount` = `amount`; `orders.commission_percent` (fixed when the courier is chosen) and `released_at` (held money settled once).
- `payouts`: one row per transfer to a payee (`payee_kind` courier/seller), unique (`method`, `trx_id`); `status` paid / failed, and for a payout that never arrived `failed_reason` (admin-only), `failed_at`, `failed_by` (migration 0022; the reversal is its own ledger transaction `payout_reversed`); `payout_accounts`: one bKash/Nagad number per user (encrypted, changed only with TOTP).
- `refunds`: `pending_approval → approved → paid` (or `rejected`), `item_refund`, `fee_bearer`, computed `buyer_amount`.
- `trx_ids`: primary key (`method`, `trx_id`) over every TrxID ever accepted or recorded, in or out.
- `payments` (Phase 5, migration 0007): `channel` manual | api; for api: `gateway_ref` (bKash paymentId, unique per method), `gateway_status` (last provider status, or `mismatch` / `completed_after_failure` = needs an admin), `gateway_expires_at`, `gateway_checked_at`. Statuses: `initiated` (api, open checkout) → `verified` | `failed`; `submitted` (manual) → `verified` | `rejected`. `verified_by` NULL on a verified payment = confirmed by the provider API.
- `webhook_events`: one row per accepted provider notification, unique (`provider`, `message_id`) so a replay is a no-op; outcome + payment id only, no payload.
- `idempotency_keys`: unique (`user_id`, `scope`, `key`) with the stored response.

Chat, search and notifications (Phase 6, migration 0008):
- `messages`: `system_code` + `system_params` (translated by the UI; `body` is the English fallback), `attachments` = private storage keys, index (`conversation_id`, `created_at`, `id`). Rows with `is_system` are final (trigger `messages_system_final`).
- `conversation_members.last_read_at` drives unread counts; `visible_from` hides older messages from a member added later.
- `user_blocks`: unique (`blocker_id`, `blocked_id`).

Messenger (Phase 19-2, migration 0013; encryption in `06-SECURITY.md` "Chat encryption"):
- `messages.body` is gone. `body_ct` (AES-256-GCM ciphertext + tag, NULL once purged), `nonce` (12 bytes), `cipher` (`aes256gcm-v1`; room for an E2EE scheme), `key_version` (which conversation key). `seq` (unique per conversation, from `conversations.last_seq`), `client_msg_id` (unique per sender: retries return the first message), `reply_to_id` (same conversation), `sent_as_admin` (an admin's answer in a support chat), `edited_at`, `deleted_at` (soft delete, indexed), `purged_at`.
- `conversation_keys`: `conversation_id`, `version` (unique together), `wrapped_dek` (Fernet), `kek_id` (fingerprint of the master key).
- `conversations`: `kind` adds `support` (`context_id` = the account), `created_by`, `request_state` (`none` / `pending` / `accepted` / `declined`), `requested_by`, `request_decided_at`, `last_seq`.
- `conversation_members`: `last_delivered_seq`, `last_read_seq` (ticks and unread), `muted_until`.
- `message_revisions`: `message_id`, `revision`, `body_ct`, `nonce`, `key_version` (the text before each edit; admins see it only on a report; purged with the message).
- `report_messages`: (`report_id`, `message_id`) unique: the messages a report covers (copied from old message reports by the migration).
- `users.chat_read_receipts`, `users.chat_show_online` (both default true).
- Phase 23-0 (migration 0016): `chat_receipt_marks` (`conversation_id`, `user_id`, `kind` delivered / read, `seq`, `at`; index on all four but `at`): one row per forward move of a member's point, so "seen at" is the first mark at or past a message's seq. `users.chat_show_typing`, `users.chat_show_last_seen` (default true), `users.last_seen_at`.

Notification targets (Phase 23-0, migration 0015):
- `notifications.target_kind` (a kind of `services/notification_targets.REGISTRY`, default `home`) and `target_id` (the entity's UUID or NULL): where the notification leads, never a URL. Old rows backfilled in batches from type + payload. Index (`user_id`, `created_at`) for newest-first pages.

Report to admin (Phase 19-3, migration 0014):
- `support_reports`: `account_id`, `conversation_id` (the account's `support` chat), `message_id` (the first message), `category` (`bug` / `payment` / `delivery` / `account` / `abuse` / `other`), `status` (`open` / `in_progress` / `resolved`), `assignee_id` (an admin), `resolved_at`, `resolved_by`. **No text column:** the text is an encrypted message. Indexes (`status`, `created_at`), `account_id`, `conversation_id`, `assignee_id`.
- `support_notes` (Phase 23-4, migration 0023): `conversation_id` (a `support` chat, cascade), `author_id` (an admin), `nonce`, `body_ct`, `key_version`, `created_at`. An admin's internal note, sealed with the chat's data key; the account never sees it. No edit or delete. Index `conversation_id`.
- Short-lived: the "same report twice" guard is an HMAC counter in Redis (24 h); the 5-an-hour limit is a sliding window there too.
- Short-lived: WebSocket tickets (hash → user + session, 30 s) and the repeated-text counter (HMAC, 10 min) are in Redis.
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

## Shop account (Phase 23-3, migrations 0020 and 0021)
`stock_movements` (one row per change of a listing's stock: `listing_id`, `change`, `quantity_after`, `reason` =
`created` / `order` / `restock` / `edit` / `import` / `sold`, `actor_id`, `order_id`, `created_at`; integer key, so rows
read in the order they happened). It starts at the migration: nothing is back-filled. `listings.low_stock_at` is the
shop's warn level (null = 3). `shops.accept_within_minutes` (default 60) is when a new order is shown as late.

## Account self service (Phase 23-1, migration 0018)
`users.status` may be `deactivated`. `profiles.institution_changed_at` limits a university change to once in 30 days; `profiles.avatar_key` (`avatars/<random>/<random>.webp`) holds the photo. `listings.hidden_with_account` marks what deactivating paused, so signing in brings back exactly that.
