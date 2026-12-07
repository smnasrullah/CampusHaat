# Phase 19-2 — Messenger-style encrypted messaging for all account types
**Model:** Opus 5.5 or Fable 5.2 for design + crypto (plan mode); Sonnet 5.5 for the chat UI
**Prerequisite:** 19-1 merged (needs `account_type`). Branch `feat/messenger`.
**Next:** 19-3 (footer + report to admin) next — it depends on the `support` conversation kind built here.
Do this in plan mode first; show the plan, wait for my OK, then build with tests first. Commit in small steps; do not touch parts that belong to other Phase 19 prompts.

## Shared context (same for all Phase 19 prompts)

### Role
You are a principal engineer + product designer taking over a working FastAPI/React marketplace (CampusHaat) and changing its account model, verification rules, messaging and dashboards without breaking its security guarantees.

## Goal (my requests, in my words, then the interpretation I want)
1. "Anyone can use the **same Gmail** to open a **delivery-man account AND a user account** separately, no problem." → Accounts are **separate per role**. Identity uniqueness becomes **per account type**, not global.
2. "User rules do **not** change. Delivery-man rules stay exactly as decided before." → Do not touch user business rules (listings, orders, jobs, reviews, reports). Delivery rules stay: admin-published rules that must be acknowledged before bidding, courier offers (fee + ETA), admin-only visibility of courier area data, fee paid to admin first, admin pays courier after delivery.
3. "**User does NOT verify with NID.**" → Remove NID/KYC for the `user` account type.
4. "**Delivery man MUST verify with NID.**" → Keep the full NID/KYC flow for `delivery`.
5. "There is **no option to choose a role** at sign-up. **Each role gets its own interface**." → Role chooser + separate registration/login/dashboard experience for **User, Delivery man, Shop** (Admin accounts are created only by an admin).
6. Feedback + report: add my Google Form link at the very bottom, shown as text "Google Form" (never the raw URL), plus a **"Report to admin"** button that opens a message box and delivers the message to admins.
7. "**Everyone can message everyone** — user, shop, admin, delivery man — with replies like Messenger; make the communication path stronger and **encrypted**."
8. "Make the dashboards much more **professional**."
9. Footer credit on every screen: **"Made by S. M. Nasrullah Hamim, Mst Tamanna Akter Hira"**.
10. "There are still some errors" → run a full bug sweep and fix everything you find.

## Decisions I am making now (record them in `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`; challenge any in your plan with a reason)
- **Account model:** one `users` row = one account of exactly one `account_type` ∈ {`user`, `delivery`, `shop`, `admin`}. Replace the multi-role `user_roles` approach: no workspace switcher, no "apply for delivery/shop" from a user account (these become registration paths). Uniqueness: `(email_idx, account_type)` and `(phone_idx, account_type)` unique; the same Gmail/phone may exist once per type. NID: unique per type among accounts that need NID (a person cannot register two *delivery* accounts with one NID). Gmail canonicalisation (dots, `+tag`, googlemail) stays.
- **Login is per type:** `/login` (user), `/delivery/login`, `/shop/login`, `/admin/login`. The same email + a different password/TOTP can exist for each type, so credentials, TOTP secrets, refresh tokens, lockout counters and password reset are **scoped by (email, account_type)**. A user-account login must never reveal that a delivery account exists with the same email (identical error messages).
- **Verification (Phase 14 stays):** Google Authenticator now, Gmail OTP plug-in later, no SMS. Every account type verifies with it.
- **Account status per type:** `user` → `PENDING_VERIFY` → `ACTIVE` immediately after verification (no KYC, no deadline). `delivery` → `PENDING_VERIFY` → `PENDING_KYC` → admin NID approval → `ACTIVE` → **plus** admin role approval (existing rule) and rules acknowledgement before bidding; NID not verified in time → `CLOSED` (existing behaviour, keep `sweep_expired_kyc`). `shop` → **NID required by default** (it handles customers' money/stock; trade licence optional). If you think shop should not need NID, say so in the plan — I will decide. `admin` → created by an admin only, TOTP re-auth, forced password change.
- **Trade-off to document in `docs/06-SECURITY.md`:** users are no longer identity-verified, so abuse controls must carry weight: keep rate limits, reports, blocking and admin suspend; add per-account new-seller limits only if I ask. Do not add new user rules beyond that.
- **Data migration:** there is no production data. Write a migration that gives every existing account an `account_type` from its primary role, removes the KYC requirement from `user` accounts (set ACTIVE), and **tells me** if any account had multiple roles (don't silently merge).
- **Messaging encryption:** default = **server-side encryption at rest + TLS in transit** (explained below). End-to-end encryption is *not* implemented now because it would block admin dispute handling, abuse reports and multi-device history; record it as an open decision with the trade-offs, and design the schema so E2EE can be added later.
- **Google Form URL** lives in config (`FEEDBACK_FORM_URL`, default `https://forms.gle/LjoZQFhrdVNw5hfCA`), exposed through `/public/config`, not hard-coded in components.


## Task — Messenger-style, encrypted messaging for everyone (Opus/Fable for design + crypto; Sonnet for UI)
**Product behaviour**
1. Any account type can message any other account type: user↔user, user↔shop, user↔delivery, anyone↔admin. Conversation kinds: `direct`, `order` (buyer/seller/courier), `contract`, `support` (Part B).
2. Messenger features: conversation list with last message, unread badges, search; threads; **reply-to (quote) a message**; emoji; image attachments (reuse upload/storage rules: magic-byte check, re-encode, size limits); typing indicator; sent/delivered/seen ticks; edit/delete own message (soft delete, "message removed"); infinite scroll history; reconnect + offline queue; optimistic send; desktop notifications/in-app toasts; "mute"; mobile-first layout (list ↔ thread), keyboard shortcuts.
3. **Finding people to message:** a people search by **display name + account type** (+ university for users) — never email/phone/NID. Delivery partners are findable only inside an active order or by admins (their area data stays admin-only). **First contact between strangers is a "message request"** (recipient accepts/declines/blocks); orders/contracts/admin conversations skip the request. Admins can always message anyone and anyone can message admins (support).
4. **Safety:** block user, report message (reporter chooses message(s) → admin can then read **only the reported messages**, decrypted on demand, each decrypt audited), per-user rate limits, max message length, link/spam heuristics, can't message yourself, blocked users can't message you, banned/closed accounts' chats become read-only.
5. Privacy rules: never leak phone/email/address in message metadata or search results; couriers see only what an order requires; read-receipts and "online" can be turned off in settings.

**Encryption design (document in `docs/06-SECURITY.md`; do not invent your own cipher)**
- In transit: TLS only; WebSocket authenticated with a short-lived ticket (not the long-lived token in the URL), origin check, per-connection and per-user rate limits, membership check on **every** event.
- At rest: each message body and attachment is encrypted with **AES-256-GCM** (use `cryptography`), a **per-conversation data key (DEK)** stored wrapped by the master key (MultiFernet / KMS-ready, with key-version id so rotation works), a fresh random 96-bit nonce per message, and the `conversation_id + message_id + sender_id` as **authenticated associated data** so ciphertext can't be moved between chats. Search index on messages is **not** built over plaintext (client-side search of loaded history only, or encrypted blind index of tokens — propose, don't leak).
- Keys: `MESSAGE_MASTER_KEYS` in env/secret store (comma list, newest first), rotation script that re-wraps DEKs without re-encrypting every message, documented backup. App must refuse to start in production if keys are missing/invalid.
- Admin access: admins cannot browse private chats. They see `support` conversations addressed to admins and reported messages only; every decrypt is audit-logged with reason.
- Future E2EE: add `key_version`/`cipher` columns now; document what a Signal-style upgrade would change and what it would cost (no admin dispute access, multi-device sync, key loss).
- Retention: soft-deleted messages are purged after N days (configurable); account closure rules documented.

**Implementation notes:** hub with a Redis pub/sub adapter (fallback in-process for dev/test); message ordering by server timestamp + monotonic sequence per conversation; idempotency key (`client_msg_id`) so retries don't duplicate; pagination cursor; unit tests for crypto (tamper → decrypt fails, wrong AAD fails, rotation keeps old messages readable), integration tests for permissions (non-member can't read/send, blocked user, request flow, admin-only-reported access, IDOR on every `{id}`), WebSocket tests, load test (100 sockets) with p95.

## Verification (show evidence)
`make lint test build` output; new/updated tests listed with counts; Playwright screenshots at 390/768/1280 px in bn+en and light+dark for everything you changed; no console errors; update the relevant files in `docs/` (workflows, features, data model, security, UI/UX) and `CLAUDE.md` where rules changed.

## Done when
Every acceptance point of this task is demonstrated with evidence, no regression in existing tests, no demo data, and you list what is left for the next Phase 19 prompt.
