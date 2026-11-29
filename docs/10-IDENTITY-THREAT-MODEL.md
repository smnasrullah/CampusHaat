# Identity hardening — threat model and design (Phase 3)

Status: **approved 2026-11-27 with the recommendations in §9 (BulkSMSBD, Brevo); built in Phase 3.** Follow-ups that were not built are listed in `09-ROADMAP-AND-OPEN-DECISIONS.md` ("Identity follow-ups").

## 1. What this phase fixes
Today a new account proves only that its owner has an authenticator app. Nobody checks that they own the email address or the phone number, so anyone can register with another person's Gmail or phone, and that person can then never register (rule: *1 Gmail + 1 phone = 1 account*). There is also no way back in after losing the authenticator and the backup codes, no list of sessions, rate limits work per process only, and `ENCRYPTION_KEY` cannot be rotated.

## 2. Threat model

**Assets:** account access (money, listings, reputation), PII (email, phone, NID, DOB), the SMS budget, the "1 identity = 1 account" guarantee.

**Attackers:** (a) an anonymous internet attacker with scripts and many IPs; (b) someone who knows the victim (classmate) and knows their email, phone and often their NID number (NID numbers leak widely in Bangladesh); (c) an attacker who has done a SIM swap, or has the victim's recycled number; (d) someone who has stolen the victim's password; (e) a careless or bribed admin.

| # | Threat | Mitigation in this design |
|---|---|---|
| T1 | Register with someone else's email/phone (squatting) | Uniqueness only on **verified** identifiers. An unverified registration reserves nothing and is deleted after 48 h. |
| T2 | Account enumeration through register / login / recovery / reset | Identical status, body and timing for known and unknown identifiers. Email/SMS are sent after the response is returned. "Already registered" goes only to the real owner's inbox, never into the HTTP response. |
| T3 | Brute-forcing the SMS OTP | 6 digits, 5 min, 5 attempts per code (counted **before** comparing, atomically in Redis), then the code is destroyed. Per-phone and per-IP limits, constant-time comparison. |
| T4 | Replaying an OTP or email link | Hash stored, single use (deleted / `consumed_at` set in the same transaction), bound to one registration or recovery id and one purpose. |
| T5 | SMS pumping (cost attack) / SMS or email bombing a victim | BD mobile numbers only (`normalize_bd_phone`), resend cooldown 60 s, at most 3 SMS per challenge, per-phone 5/24 h, per-IP 10/h, a **global daily SMS cap** that stops sending and alerts admin, and a CAPTCHA before every SMS send. Per-email: 3 mails/24 h. |
| T6 | Credential stuffing on login | Existing account lock (5 → 15 min) + CAPTCHA after 3 failures per IP **or** per identifier. The per-identifier counter counts unknown identifiers too, so whether a CAPTCHA appears reveals nothing. |
| T7 | Account takeover through "recovery" (attacker types b + c) | Recovery needs email link **and** SMS OTP **and** NID match **and** password **and** admin approval, then a 24 h cooling-off period with notices to email and phone and a one-click cancel. Old sessions and backup codes die on re-enrolment. |
| T8 | Stolen session / device | Session list with revoke-one and revoke-all. Revocation takes effect immediately (access JWT carries `sid`, checked on each request). Email on new-device login and on password/2FA change. |
| T9 | Email security scanners "clicking" the link | The link opens a frontend page; only the explicit POST from that page consumes the token. GET has no side effects. |
| T10 | Leaked DB or backups | Unchanged rules: argon2id, HMAC token hashes, Fernet PII. New: MultiFernet key rotation script. |
| T11 | Redis down or flushed | Fail **closed** on OTP and on rate limits for auth endpoints (503 `service_unavailable`). Losing Redis only loses in-flight OTPs; users press "resend". |
| T12 | Rogue admin approves a recovery | Admin cannot approve their own request. Every view and decision is audited. The cooling-off notice reaches the real owner. A second admin approval is listed as an open decision (§9). |

Out of scope: rotating `HMAC_KEY` (blind indexes would need recomputing, so it gets a roadmap entry), encryption at rest for NID image files (Phase 10/11), changing email or phone after signup (roadmap).

## 3. Registration flow
```mermaid
sequenceDiagram
  actor U as User
  participant W as Web
  participant A as API
  U->>W: email, phone, password, profile, CAPTCHA
  W->>A: POST /auth/register
  A->>A: validate, canonicalise, create pending_registration (no uniqueness check, nothing sent)
  A-->>W: 202 {registration_token, expires_at, methods}  (identical for every input)
  W->>A: POST /auth/register/method {registration_token, method}
  alt totp
    A-->>W: {totp_uri, totp_secret}  (stored encrypted on the pending row)
    W->>A: POST /auth/register/totp/confirm {registration_token, code}
  else email_otp (when enabled)
    A--)U: email: 6-digit code (or, if the address already has an account, "you already have an account" with no code)
    W->>A: POST /auth/register/email-otp/verify {registration_token, code}
  end
  Note over A: in ONE transaction re-check that neither identifier is on another account,<br/>INSERT users (UNIQUE email_idx/phone_idx) as PENDING_KYC, enrol the method
```
- The `registration_token` (JWT, purpose `registration`, 48 h) is the only key to a pending sign-up. Every verification subject is built from the stored pending row (blind index + stored address), never from request input.
- No SMS and no email link. With TOTP (the default) the email and phone are **not** proven: `email_verified_at` stays NULL and `verified_via = totp`. Once Gmail OTP is switched on, the real owner of an address can reclaim it (email claim, admin-reviewed).
- With Gmail OTP, a sign-up for an address that already has an account gets the same limits, the same response and the same verify answers as a free address: a code row is stored but never mailed, and the owner gets "you already have an account".
- If an identifier is on another account at completion, the response is `identifier_in_use` and the pending row is deleted. Several pending registrations may name the same identifiers; the first to complete wins.
- Limits: `/auth/register/totp/confirm` 5 tries per sign-up + 10/10 min per IP; email codes 5 tries per code, resend cooldown, 5 sends/hour per address and per IP; `/auth/register/email-otp/verify` 10/10 min per IP.
- **State machine:** the `users` row is created only after the proof, directly as `PENDING_KYC`. `create_admin.py` marks the bootstrap admin as verified by the operator and audits it as `auth.bootstrap_verified`.

## 4. Lost authenticator
1. **Backup code** (exists): log in with a backup code, then `POST /me/totp/reenrol` (password + backup code) → new secret, new backup codes, all other sessions revoked, notification email.
2. **Recovery request** when no backup code is left:
   1. `POST /auth/recovery/start {identifier}` + CAPTCHA → always `202`. If the account exists and is not BLOCKED, a link goes to the **stored** email and an OTP to the **stored** phone. Nothing is ever sent to an address the requester typed.
   2. `POST /auth/recovery/verify {token, sms_code, nid_number, password}` (`token` from the email link, so the step works on any device and `start` needs to return nothing account-specific). The NID is checked by blind index against the account's **APPROVED** KYC submission. On any failure the response is a single generic `recovery_failed`, so it does not say which factor was wrong. After 3 failed requests per account in 7 days, new requests are refused for 7 days (silently, same 202) and admin is alerted.
   3. When all factors pass, the request goes to the admin queue as `PENDING_ADMIN`. The admin sees factor results (pass/fail, no PII), account age, recent security events, IP/UA, and approves or rejects. The admin cannot be the requester.
   4. **Approved** → email + SMS to the owner: "recovery approved, usable after 24 h, click here to cancel". After 24 h the user logs in with password + the one-time recovery token → TOTP re-enrolment, new backup codes, all sessions revoked, old backup codes deleted.
3. Every step is audited: `recovery.start`, `recovery.factor_failed` (which factor, no values), `recovery.submitted`, `admin.recovery_view`, `admin.recovery_approve|reject`, `recovery.cancel`, `recovery.completed`.

## 5. Sessions and devices
- New table `user_sessions` (id = today's refresh-token `family_id`). Every refresh rotation updates `last_seen_at`, IP and UA. The access JWT carries `sid`, and `_load_user` rejects a revoked session at once (one primary-key lookup per request).
- `GET /me/sessions` (current one flagged), `DELETE /me/sessions/{id}` (ownership-checked, with an IDOR test), `POST /me/sessions/revoke-all {keep_current}`. Password change, reset and 2FA re-enrolment revoke all sessions (as today).
- **New device** = a random `ch_device` cookie (httpOnly, 1 year). The server stores its HMAC in `known_devices`. A login from a device not on that list sends an email. IP or user-agent alone is not used, because Bangladeshi mobile IPs change constantly behind CGNAT and would trigger false alarms.
- Emails (bn + en, following profile language): new-device login, password changed/reset, 2FA re-enrolled, backup codes regenerated, recovery started/approved/completed. They contain no codes and no links that log anyone in.

## 6. Infrastructure pieces
- **Rate limiting:** a `RateLimitBackend` interface (`hit(key, limit, window) -> (allowed, retry_after)`) with `MemoryBackend` (tests/dev) and `RedisBackend` (a sliding window in one Lua script, so it is atomic). The `RateLimit(...)` dependency keeps its signature, adds `Retry-After`, and can also key on the identifier's blind index. Production refuses to start without `REDIS_URL`. A `redis:7-alpine` service is added to `docker-compose.yml`.
- **Client IP fix (existing bug):** uvicorn runs `--proxy-headers` without `--forwarded-allow-ips`, so behind the nginx container the client IP is probably nginx's. A setting `trusted_proxies` + uvicorn flag fixes this. IPv6 clients are limited per /64. Per-IP limits stay generous because of CGNAT, and the per-identifier limits and CAPTCHA do most of the work.
- **OTP store:** a `ChallengeStore` interface on the same Redis/memory backends. It holds the code HMAC, the attempts counter and the send counter, with a TTL.
- **Email:** an `EmailSender` interface: `console` (dev, prints that a mail was sent but not its contents to logs, and writes the full mail to `storage/dev-mail/`), `memory` (tests), `smtp` (stdlib `smtplib` in a thread; works with Brevo, Resend and SES SMTP).
- **SMS:** an `SmsSender` interface: `console`, `memory`, and one real Bangladeshi gateway through `httpx`. Logs show the masked number (`+88017******12`) and never the code.
- **CAPTCHA:** a `CaptchaVerifier` interface: `disabled` (dev/test default), `turnstile` (server-side `siteverify`). Always required on register, recovery start and SMS resend; on login and password reset, after 3 failures (per IP or per identifier). The frontend loads the Turnstile script directly (no npm package), and the CSP is updated.
- **Delivery after response:** mail and SMS are sent from a FastAPI background task after commit, for known and unknown accounts alike, so response time leaks nothing. (A durable outbox is a Phase 7 item.)
- **Key rotation:** `ENCRYPTION_KEYS` = comma list, first = current key (the old `ENCRYPTION_KEY` still works as a one-key list). `python -m app.scripts.rotate_encryption_key [--dry-run] [--batch 500]` re-encrypts every `*_enc` column (`users.email/phone/totp_secret`, `profiles.student_id`, `kyc_submissions.nid/dob`, `shops.trade_license`, `orders.drop_address`, payment `sender/receiver_number`, plus the new tables) with `MultiFernet.rotate`. It commits per batch, can be resumed, and finishes with a verify pass. The procedure goes in `06-SECURITY.md`: add new key first → deploy → run script → verify → remove old key → deploy.

## 7. Data model (one new migration, `0005_identity_hardening`)
| Table | Key columns |
|---|---|
| `pending_registrations` | id, email_enc, email_idx (**not unique**, indexed), phone_enc, phone_idx (not unique), password_hash, full_name, profession, institution_id, department, batch_year, area_id, email_token_hash, email_token_expires_at, email_verified_at, phone_verified_at, ip, created_at, expires_at (+48 h) |
| `users` (+) | email_verified_at, phone_verified_at. Existing UNIQUE indexes stay, because every `users` row is now verified. |
| `user_sessions` | id (= family_id), user_id, device_id, ip, user_agent, created_at, last_seen_at, revoked_at, revoked_reason. Backfilled from existing refresh-token families. |
| `known_devices` | user_id, device_hash, first_seen_at, last_seen_at; UNIQUE(user_id, device_hash) |
| `recovery_requests` | id, user_id, status (`started → pending_admin → approved → completed`; or `rejected / cancelled / expired`), email_token_hash, factor results (bools), reviewed_by, reviewed_at, reject_reason, usable_after, recovery_token_hash, ip, user_agent, created_at, expires_at |
| Redis | `otp:{purpose}:{id}` (hash, ttl), `otp-cd:{id}` (cooldown), `rl:{scope}:{key}`, `fail:{scope}:{key}` (CAPTCHA trigger), `sms:day:{date}` (global cap) |

A sweep function `sweep_expired_registrations()` (like `sweep_expired_kyc`) deletes expired pending rows. Expired rows are also ignored on read, so correctness does not depend on the sweep running.

## 8. Failure cases
| Case | Behaviour |
|---|---|
| SMS gateway down / slow (common at peak hours) | The send fails in the background; status shows `sms_failed_retry`; resend allowed after the cooldown; admin alert after N consecutive gateway errors. |
| SMS arrives after 5 min | The user resends; the old code becomes invalid as soon as a new one is issued. |
| Email in spam / never arrives | "Resend email" (3/24 h); the registration stays valid for 48 h. |
| User switches device mid-signup | The email link works anywhere; the phone step and TOTP setup need the original `registration_token`. If lost, register again (the old pending row expires). |
| Recycled phone number held by a dormant account | `identifier_in_use` → support. Admin action "release phone" (audited), only for accounts inactive for ≥ 12 months. |
| Two people finish the same phone at once | The UNIQUE index decides; the loser gets `identifier_in_use`. |
| Redis unavailable | Auth endpoints that need OTP or rate state return 503; read-only browsing is unaffected. |
| Key rotation interrupted | Re-run the script; rows already on the new key are skipped. |
| Owner cancels an approved recovery | Request → `cancelled`, sessions revoked, admin alerted for review. |

## 9. Decisions I need from you
1. **SMS gateway:** which one (SSL Wireless / BulkSMSBD / Alpha SMS)? Does it have a sandbox or test credits? If not, "dev end-to-end" means a real SMS on low test credit. **Email:** which SMTP provider?
2. **Recovery also requires the password** (recommended: NID numbers are not secret in Bangladesh). If someone has lost the password as well, that becomes an in-person / video check by admin, outside this flow.
3. **Accounts with no APPROVED NID** (still `PENDING_KYC`) have no NID to match. Recommended: no self-service recovery; they close and re-register after the pending account expires or is closed.
4. **Cooling-off period** after admin approval: 24 h recommended. Should a **second admin** have to approve? Recommended later, once there is more than one admin.
5. **No new Python dependencies** (`redis`, `httpx`, `smtplib` are present). Tests use the in-memory backends; a separate CI job runs the Redis backend tests against a real Redis service. Do you want `fakeredis` instead? I'd skip it.
6. OK to add a `redis:7-alpine` service to `docker-compose.yml`?

## 10. Tests that will prove it (all abuse cases)
- OTP: 6th attempt fails even with the right code; parallel guesses cannot exceed 5 (atomic counter); expired code fails; code for registration A fails on B; a code used once fails the second time; resend invalidates the old code.
- Resend flooding: cooldown enforced; max 3 per challenge; per-phone 5/24 h across different registrations and IPs; per-IP limit; the global daily cap stops sending.
- Email link: single use; expired after 24 h; GET has no side effect; link alone does not return a setup token or a session.
- Squatting: attacker registers victim's phone and never verifies → victim registers, verifies, gets an account; attacker's pending row then fails; rows expire at 48 h; cannot reach PENDING_KYC with only one identifier verified.
- Enumeration: register, login, password reset, recovery start return byte-identical bodies and status codes for existing vs unknown identifiers (and CAPTCHA-required state does not differ); timing difference is checked loosely (no mail sent inline).
- Recovery: each wrong factor → the same generic error; NID of another user fails; works only after admin approval and cooling-off; cancel link works; admin cannot approve own; all audit rows written without PII.
- Sessions: list shows only own sessions; deleting another user's session id → 404 (IDOR); revoked session's access token is rejected immediately; revoke-all keeps current only when asked.
- New-device email sent once per device; notifications on password/2FA change.
- Rate limit: memory and Redis backends pass the same contract test; `Retry-After` set; client IP from trusted proxy only (spoofed `X-Forwarded-For` from an untrusted peer ignored).
- Key rotation: data encrypted with old key readable after rotation with new key only; re-run is a no-op; dry-run changes nothing.
- CAPTCHA: required where specified; failing token rejected; `disabled` mode in tests.

## 11. Frontend work (summary)
Register wizard: details → "check email + enter SMS code" (with resend timers) → TOTP. There is also a `/verify-email` page, a Settings → Sessions page, a "Lost authenticator" recovery flow, and an admin recovery queue. Every string is added in bn + en, tested at 360 px, in dark and light mode, and with reduced motion.

## 12. Docs and diagrams to update when built
`03-WORKFLOWS.md` (sign-up and account state diagrams, recovery flow), `05-DATA-MODEL.md`, `06-SECURITY.md` (known limits 1–3 resolved, rotation procedure), `09-ROADMAP...` (HMAC rotation, email/phone change, outbox, second-admin approval).
