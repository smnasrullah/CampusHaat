# Security model

## "Hash" vs "encrypt" — what is stored how
| Data | Stored as | Why |
|---|---|---|
| password | **argon2id** hash | never needs to be read back |
| refresh token, backup codes, email/recovery link tokens, device cookie | **HMAC-SHA256** (keyed with `HMAC_KEY`) of a high-entropy random value | DB leak ≠ session theft |
| SMS one-time codes | HMAC bound to purpose + challenge id, in Redis with a 5 min TTL | never in the DB, never logged |
| TOTP secret, NID number, DOB, phone, email | **Fernet (AES-128-CBC+HMAC) encrypted**, `MultiFernet` so keys can rotate | admin must *read* NID to verify; TOTP needs the secret |
| email/phone/NID uniqueness + lookup | **HMAC-SHA256 blind index** | "1 Gmail + 1 phone = 1 account" without plaintext in an index |
| backup codes | HMAC-hashed, single-use (8 per user) | |
| NID images | private storage dir, magic-byte validated, served only to admins through an authenticated endpoint, `no-store`, every view audited | |
| listing photos (public) | decoded and re-encoded to WebP (EXIF/GPS and appended payloads dropped), random names, kept apart from NID files (`storage/public` or the S3 bucket) | meant to be seen by anyone |

## Controls
- Uploads: 5 MB limit, magic-byte check, 40-megapixel limit before decoding, owner-only, rate limited. `/media` serves only server-generated listing-photo key names, so NID files are unreachable through it.
- **Ownership proof (Phase 3):** an account exists only after the email (single-use link, 24 h, consumed by an explicit POST so mail scanners cannot click it) **and** the phone (6-digit SMS code) are proven. Uniqueness is enforced on verified identifiers only; unverified sign-ups reserve nothing and vanish after 48 h. Threat model: `10-IDENTITY-THREAT-MODEL.md`.
- SMS codes: 5 attempts per code (counted atomically before comparing), 5 min, 60 s resend cooldown, 3 SMS per sign-up/recovery, 5 SMS per phone per day, 10 per IP per hour, a global daily cap, Bangladeshi mobile numbers only. Emails: 3 per address per day.
- No enumeration: register, login, password reset and recovery start answer the same for known and unknown accounts (a locked account looks like a wrong password); mail and SMS go out after the response.
- Access JWT 15 min, kept **in memory** (not localStorage), bound to a `user_sessions` row (`sid`) that is checked on every request, so logout / "log out that device" / password change take effect immediately. Refresh = httpOnly + SameSite=Strict cookie, rotated every use, **reuse of an old token revokes that session**.
- Email to the owner on new-device sign-in (`ch_device` cookie), password change/reset, authenticator re-enrolment and every recovery step.
- Lost authenticator: backup code → self-service re-enrolment; otherwise recovery = email link + SMS + NID (admin-approved one) + password, one try, admin approval (not one's own), 24 h cool-off with a cancel link, then re-enrolment with new backup codes and every session revoked. All steps audited without PII.
- TOTP replay protection (`totp_last_step`), ±1 step window, 5 failed logins → 15 min lock.
- Login and forgot-password accept any ONE enrolled + enabled method (TOTP, Gmail OTP) or a backup code (`services/signin.py`). Wrong codes of every method feed the same lockout counter; a locked account answers `invalid_code` before any check, so a correct code is not consumed. Enrolled methods that are all switched off give `403 no_method_available`, never a new authenticator on the password alone.
- Security settings (`services/verification/enrolment.py`, `/me/verification*`): the overview never contains a secret, code or hash. Adding Gmail OTP needs a code mailed to the stored address (purpose `enrol`) and marks the email verified. Removing a method needs a fresh code of a DIFFERENT enrolled method (a code of the same method or a backup code gives `proof_must_be_other_method`), never removes the last usable one (`last_method`, re-checked under the row lock), revokes every other session and mails the owner. Removing the authenticator wipes its secret, replay step, pending secret and the backup codes, so the zero-method setup path can never hand the old secret back.
- Rate limits: sliding windows in Redis (memory only for tests/dev), per IP (IPv6 per /64) and per identifier blind index; `Retry-After` on 429. Redis errors fail closed (503). Client IP comes from `X-Forwarded-For` only when the direct peer is in `TRUSTED_PROXIES`.
- CAPTCHA (Cloudflare Turnstile) always on register, SMS/email resend and recovery start; on login and password reset after 3 failures per IP or per identifier (unknown identifiers count too).
- Strict role dependencies on every route; admin creation needs the creator's fresh TOTP; admin actions + PII views written to `audit_logs`.
- The service worker stores the app files and the PUBLIC reference data only (`/areas`, `/institutions`, `/categories`). Never add an authenticated or personal response to its cache (`frontend/vite.config.ts`).
- A write is committed before the response is sent (`Depends(get_db, scope="function")`), so a failed commit is never reported as success.
- Security headers, generic 500 handler (no stack traces), CORS allow-list, CI runs `pip-audit`, `npm audit`, gitleaks.
- `.env` and `storage/` are gitignored and excluded from the zip.

## Rules added by the security audit (Phase 10, `SECURITY-AUDIT.md`)
- Every password or one-time-code check reads the account through `accounts.lock_user` (row lock). A signed-in step-up uses `accounts.require_step_up(db, user, method, code, ...)` with any enrolled + enabled method (purpose `sensitive_action`; lockout checked first, replay protection, audited failures, one strike on the shared counter). Admin step-up stays authenticator-only (`accounts.require_totp`). Backup codes are not step-up proof. Do not call `verify_totp` on a user row directly.
- A refresh token rotates once (row lock); the web app serialises refreshes across tabs with a Web Lock. A refresh with no cookie answers `204` (nobody is signed in, nothing is issued); a bad, expired or reused token is still `401`.
- On an order, taking part wins over being an admin. Role endpoints change delivery / shop applications only, never one's own.
- Couriers get `CourierRequestOut` for open orders (items and areas). Transaction ids never go into order history or chat.
- NID uploads are decoded before anything is stored; one live submission per NID and per account is a database index.
- `audit_logs` is append-only (ORM guard + PostgreSQL triggers). Admin screens that show personal data write an audit row.
- Production refuses signing keys under 32 characters, insecure cookie or wildcard CORS settings.
- The proxy overwrites `X-Forwarded-For`, sends a content security policy without inline scripts and logs no query strings. A load balancer or TLS terminator in front of it needs `set_real_ip_from` / `real_ip_header`.
- 422 answers carry no submitted values; database errors are logged without parameters; the API access log drops query strings.

## Chat, notifications and search (Phase 6)
- **Membership is the authorisation** for every conversation route, attachment and typing event; message ids from other conversations are not found. Users cannot create `order` / `contract` chats, and listing / posting chats are validated against the listing / posting (before Phase 6 any kind and context could be sent).
- **WebSocket** (`/api/v1/ws`): the access token is the first frame, never in the URL (proxies log URLs). Session and account are re-checked every `WS_REVALIDATE_SECONDS` (30), so logout or a block can take up to that long to close a socket. Limits: 10 s to authenticate, 5 sockets per user per worker, connects per IP, 40 frames per 10 s, 4 KB per frame (uvicorn `--ws-max-size 65536`), idle close, slow readers dropped. Events are published only after the database commit.
- **Abuse:** 30 messages a minute and 30 photos an hour per user (shared across workers, fail closed if Redis is down); block and report; system messages are final in the ORM and in PostgreSQL.
- **Attachments:** images only, re-encoded like listing photos (EXIF/GPS dropped), random names in private storage (`storage/private`, or the private bucket under `chat/`), streamed only after a membership check, `private, no-store`.
- **Admin access to chats:** only a reported message and its photos, each view audited (`admin.reported_message_view`).
- **Web Push SSRF:** the browser hands the server a URL to POST to, so only `https` on port 443 of known push services (`PUSH_ALLOWED_HOSTS`) is accepted, redirects are not followed, and the endpoint and keys are encrypted at rest. A subscription belongs to one login session: logged-out or expired sessions get nothing and are deleted; a shared browser moves to whoever subscribes last.
- **Nothing personal leaves the app:** emails and pushes carry an order number or a count, never message text, names, numbers, addresses or the admin's rejection reason.
- **Search:** queries are normalised to letters and digits (no SQL wildcards), bound as parameters; posting visibility is part of the SQL.

## Jobs, contracts and the scheduler (Phase 7)
- **Membership:** every contract route needs the caller to be its client or freelancer; anyone else gets the same 404 as an unknown id. Milestones, submissions and files are looked up *within* that contract. Changes lock the contract row and re-read it.
- **Invitations without enumeration:** inviting an email answers the same whether or not it has an account; only a blind index and an encrypted masked address are stored. Username lookup is exact-match only (no people search), returns username and name, treats blocked pairs as unknown, and is rate limited (60 / minute). Invitations: `JOB_INVITES_PER_HOUR` per poster, 50 per post.
- **Work files:** allow-list by extension *and* content (PDF, ZIP, Office, images, UTF-8 text), 10 MB each, 5 per submission, 20 submissions an hour; random storage keys in private storage; names cleaned of paths and control / direction characters; served only as `attachment`, `application/octet-stream`, `nosniff`, `private, no-store`. They are **not** virus scanned and images keep their metadata (they are the deliverable).
- **Payment records** are claims between two people: Idempotency-Key required, freelancer confirms or disputes them, nothing enters the ledger or the TrxID registry, TrxIDs are not logged or audited.
- **Admin:** contracts are readable only once disputed; list actions, views and file downloads are audited; no self-resolution.
- **Outside the app** an invitation notice carries no post title or name.
- **Scheduler logs** contain job names, counts and error class names only. **Backups:** `pg_dump` gets the password through the environment; files are `0600` in a `0700` folder, never in the image or git. They are not encrypted beyond the PII columns and stay on the same host until off-site copying exists.

## Payment gateways (Phase 5)
- **Mode per wallet**: `PAYMENT_MODE_BKASH` / `PAYMENT_MODE_NAGAD` = `manual` (TrxID + admin, default) or `api`. Startup refuses `api` with missing credentials, a non-https base URL, the sandbox URL in production, or Nagad (not integrated). A payment keeps the channel it was made through, so switching back to manual does not strand open API checkouts.
- **Credentials** only from env/secret store (`BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET`). The bKash `id_token` / `refresh_token` live in Redis Fernet-encrypted, shared by all workers (bKash allows two token calls per hour; we enforce it). Nothing in `payment_providers/` logs a request or response body, only the provider's status/error code; tests assert the token, secret and payer number never reach the logs or `audit_logs`.
- **What is trusted**: only bKash's API answers (Execute / Query / Refund Status). The browser redirect (`paymentID`, `status`) and the IPN body are hints that decide *when* we ask. A payment is marked VERIFIED only if provider payment id, our invoice (= payment id), currency BDT, amount, the order's current amount due and a never-used TrxID all match; otherwise it is parked as `gateway_status = "mismatch"` and audited.
- **Return endpoint** (`POST /payments/{method}/return`): signed-in payer only; any other caller (seller, courier, admin) gets the same 404 as an unknown id.
- **IPN webhook** (`POST /api/v1/payments/webhooks/bkash`, no user; auth = signature): AWS SNS signature (v1 SHA1 / v2 SHA256, PKCS#1 v1.5) over the canonical string, certificate URL pinned to `https://sns.<region>.amazonaws.com/...pem` (we never fetch from another host), `TopicArn` must equal `BKASH_IPN_TOPIC_ARN` (empty = refuse all), `Timestamp` within `WEBHOOK_MAX_AGE_MINUTES`, `MessageId` unique in `webhook_events` (replays are no-ops), body ≤ 64 KB. Refusals are audited with the reason only. `webhook_events` stores no payload (it carries the payer's number).
- **Never charged for a dropped checkout**: FAILED only after a successful Query says "not Completed", and FAILED payments are never executed.

### bKash sandbox checklist (before switching production to `api`)
Things the public docs leave open; confirm each in the sandbox and update `payment_providers/bkash.py` if it differs:
1. `Authorization` header: the samples send the bare `id_token`; the field table says "Bearer token". We send it bare.
2. Create Payment: no `mode` field is listed on the "without agreement" page; we send none.
3. `amount` / `refundAmount` are sent as strings with two decimals (`"60.00"`).
4. The callback parameter is `paymentID`; check whether it also carries `trxID`/`signature` and what the signature is over (we do not rely on it).
5. Non-"Completed" `transactionStatus` words other than "Initiated" (e.g. after expiry) — we treat every one as "not completed".
6. Production base URL (only the sandbox `https://tokenized.sandbox.bka.sh/v2/tokenized-checkout` is published).
7. IPN: ask bKash support to subscribe `https://<domain>/api/v1/payments/webhooks/bkash`, set `BKASH_IPN_TOPIC_ARN` from the confirmation, check whether `Message` arrives as a JSON string (SNS standard, required by us) and the SignatureVersion.
8. Browser end-to-end: pay a sandbox order with a sandbox wallet, land on `/app/orders/<id>/pay/bkash`, see COURIER_ASSIGNED; cancel one; close the tab on another and let `python -m app.scripts.poll_gateway_payments` settle it; refund one from the admin Refunds page.

## Rotating ENCRYPTION_KEY
1. `make secrets`, copy the new `ENCRYPTION_KEY` value.
2. In `.env`: `ENCRYPTION_KEYS=<new>,<old>` (newest **first**). While set it replaces `ENCRYPTION_KEY`: new data is written with `<new>`, both keys can read.
3. Restart every API worker.
4. `make rotate-key ARGS=--dry-run` (counts values per column), then `make rotate-key`. It re-encrypts every `*_enc` column in batches, commits per batch, skips values already on `<new>`, and can be re-run after an interruption. It ends with a verify pass and exits non-zero if anything is still unreadable with `<new>`.
5. `ENCRYPTION_KEYS=<new>` → restart. Keep `<old>` in the offline backup until every database backup made before step 4 has expired; those backups need it.

`HMAC_KEY` cannot be rotated this way: the blind indexes (email/phone/NID uniqueness) and token hashes are derived from it (roadmap).

## Known limits (be honest)
1. Email/phone ownership is proven at sign-up only. Changing the email or phone later is not built yet (roadmap); when it is, it must repeat the proof.
2. Recovery needs an admin-approved NID; an account still waiting for NID review has no self-service recovery (by decision). A user who lost the password too needs an in-person / video check outside the app.
3. Keep `ENCRYPTION_KEY` / `HMAC_KEY` backed up outside the server. `HMAC_KEY` rotation is not built.
4. NID images are on local disk (the S3 backend covers listing photos only): use an encrypted volume in production.
5. Bangladesh NID data is personal data — follow the Personal Data Protection law/rules in force; get legal advice before launch.
6. Listing photo URLs are cached for a year, so a deleted photo can survive in browser or proxy caches. Photo contents are not moderated.
7. The 5 MB limit is applied after the request body has been received; nginx caps bodies at 12 MB, so do not expose the API without it.
8. The BulkSMSBD request format (`api_key`, `type`, `number`, `senderid`, `message`; success = `response_code` 202) is from their usual public API but was **not checked against their current docs** (behind a login). Send one test SMS before going live.
9. SIM swap: someone who takes over the victim's number and mailbox, knows the NID and the password still needs an admin to approve, and the real owner gets 24 h and an email to cancel. That is a delay, not a guarantee — admins must read the recent-events list before approving.
10. Email and SMS are sent from in-process background tasks after the response: a crash in that moment loses the message (the user presses "resend"). A durable outbox for them is still to be built (roadmap).
11. The bKash integration was built from the public docs and tested against a fake built from their samples, **not** against the real sandbox (no credentials yet). Work through the sandbox checklist above before turning `api` on. Calls to bKash happen inside the DB transaction that holds the payment/order row locks (≤ 30 s timeout); if the commit fails after bKash captured, the payment stays INITIATED and Query (return page, IPN or poll) settles it.
12. Chat content is stored unencrypted in the database and is not moderated; photos are not scanned. There is no admin view of a whole order chat for disputes (roadmap).
13. Browser push was tested up to the push service (real `pywebpush` encryption with the HTTP call faked, and the service worker with an injected push); delivery through Google / Mozilla / Apple has **not** been tried.
