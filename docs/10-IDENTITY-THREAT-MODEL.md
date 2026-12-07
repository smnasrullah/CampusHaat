# Identity hardening — threat model and design (Phase 3)

Status: Phase 3 (2026-11-27) built identity hardening with email link + SMS. **Superseded on 2026-11-30 (Phase 14):** identity is now proven by ONE enabled verification method (authenticator app, or Gmail code when switched on) and **SMS is removed everywhere**. Sections 1-2, 4, 6-8 and 10 below describe the current design; the sessions, rate-limit, CAPTCHA and key-rotation parts of Phase 3 are unchanged. Follow-ups that were not built are listed in `09-ROADMAP-AND-OPEN-DECISIONS.md`. To switch Gmail codes on: `ENABLE-EMAIL-OTP.md`.

## 1. What this phase fixes
Phase 3 added sessions, recovery, shared rate limits and key rotation. Phase 14 replaced its "email link + SMS" ownership proof, which depended on a paid SMS gateway, with a method registry: any ONE enabled method (authenticator app now, Gmail code when switched on) proves identity. The consequence, accepted by the user, is that with the authenticator alone nobody checks that the sign-up's Gmail address or phone belongs to the person, so someone can register with another person's Gmail or phone and block that person (rule: *1 Gmail + 1 phone = 1 account*). The mitigation for email is the reclaim flow (email claim, admin-reviewed, available once Gmail codes are on); phones have no mitigation (T13).

## 2. Threat model

**Assets:** account access (money, listings, reputation), PII (email, phone, NID, DOB), the mail sender's reputation, the "1 identity = 1 account" guarantee.

**Attackers:** (a) an anonymous internet attacker with scripts and many IPs; (b) someone who knows the victim (classmate) and knows their email, phone and often their NID number (NID numbers leak widely in Bangladesh); (c) an attacker who controls the victim's mailbox or holds their recycled phone number; (d) someone who has stolen the victim's password; (e) a careless or bribed admin.

| # | Threat | Mitigation in this design |
|---|---|---|
| T1 | Register with someone else's email/phone (squatting) | An unproven sign-up reserves nothing and is deleted after 48 h. **Weakened in Phase 14:** with the authenticator, completing a sign-up proves neither identifier, so a squatter can hold someone's address or phone. Email: the email-claim flow (T13). Phone: none (T13). |
| T2 | Account enumeration through register / login / recovery / reset | Identical status, body and timing for known and unknown identifiers. Mail is sent after the response is returned. "Already registered" goes only to the real owner's inbox, never into the HTTP response. **Exception, accepted (T14):** sign-up completion answers `identifier_in_use`. |
| T3 | Brute-forcing a Gmail code | 6 digits, 10 min, 5 attempts per code (one conditional UPDATE on a separate connection, so parallel guesses and rollbacks cannot add tries), then the code is destroyed. Constant-time comparison; wrong codes of every method feed the shared lockout. |
| T4 | Replaying a code or recovery token | Only an HMAC is stored, single use (`consumed_at` set in the same transaction), bound to one subject (user or pending sign-up), one purpose and the row id. Authenticator codes: replay step stored. |
| T5 | Mail bombing a victim / burning the sender's reputation | Resend cooldown 60 s, 5 sends an hour per identifier subject and per IP, keyed on the blind index so unknown addresses behave the same, CAPTCHA on register, recovery start and email-claim start, and a silent daily cap of 20 per address for the purposes anyone can trigger (T15). There is no SMS, so no SMS pumping. |
| T6 | Credential stuffing on login | Existing account lock (5 → 15 min) + CAPTCHA after 3 failures per IP **or** per identifier. The per-identifier counter counts unknown identifiers too, so whether a CAPTCHA appears reveals nothing. |
| T7 | Account takeover through "recovery" (attacker types b + c) | Recovery needs the NID to match the approved one **and** the password **and** an open account (**and** the mailed link, only while Gmail codes are on), then admin approval and a 24 h cooling-off period with a notice in the app and by email and a cancel. With Gmail codes off the mailbox is not a factor (the requester receives the recovery key in the response), which is why the owner's inbox gets token-free warnings and the admin must read the recent-events list. Old sessions and backup codes die on re-enrolment. |
| T8 | Stolen session / device | Session list with revoke-one and revoke-all. Revocation takes effect immediately (access JWT carries `sid`, checked on each request). Email on new-device login and on password/2FA change. |
| T9 | Email security scanners "clicking" a link | The recovery links open a frontend page; only the explicit POST from that page consumes the token. GET has no side effects. Gmail codes are typed, not clicked. |
| T10 | Leaked DB or backups | Unchanged rules: argon2id, HMAC token hashes, Fernet PII. New: MultiFernet key rotation script. |
| T11 | Redis down or flushed | Fail **closed** on rate limits for auth endpoints (503 `service_unavailable`). Gmail codes live in the database, so losing Redis loses only counters and cooldowns. |
| T12 | Rogue admin approves a recovery | Admin cannot approve their own request. Every view and decision is audited. The cooling-off notice reaches the real owner. A second admin approval is listed as an open decision (§9). |
| T13 | Squatting on an email or phone because TOTP sign-up proves neither | **Email:** once Gmail codes are on, the real owner proves the mailbox by code and files an email claim; an admin approves (refused while the squatter's account has open orders, contracts, postings or ledger balances), the squatter's account is CLOSED (`email_claimed`), only the email is released and a reclaimed address must be proven by Gmail code at the next sign-up. **Phone: no mitigation**; the number stays with the squatter until an admin acts (open decision in `09`). |
| T14 | Enumeration through `identifier_in_use` at sign-up completion | Previous text justified revealing it by "both identifiers proven". That no longer holds: it now needs only a TOTP proof. It is bounded by CAPTCHA and 10 an hour per IP on `/auth/register`, plus a valid authenticator code; the Gmail path also reveals phones. **Accepted risk**, the user is informed; keeping it long-term is an open decision. |
| T16 | Taking over an account through "resume" (Phase 16) | Only a row nobody ever verified or signed in to (`03-WORKFLOWS.md`, "Unfinished accounts"); a row with a proven mailbox or phone needs that mailbox proven again; one shared identifier needs the row to be over 1 h old. Nothing is decided at `/auth/register`, so it reveals nothing. Residual: someone who knows both identifiers of a never-verified row can finish it as their own; it holds no data, and the TOTP squatting risk (T13) already allows the same for a free address. |
| T15 | Exhausting one address's mail budget to block its owner | Only sign-up, password reset and email claim are capped (20 a day per address, silent). An anonymous party can therefore exhaust those three flows for an address for 24 h; login and step-up mails are exempt, so the owner can still sign in. Residual. |
| T16 | Burning an account's recovery budget | Anyone who knows an identifier can cause 3 failed recovery requests in 7 days, which blocks the owner's recovery for 7 days. Residual. |

Out of scope: proving phone ownership (no SMS), rotating `HMAC_KEY` (blind indexes would need recomputing, so it gets a roadmap entry), encryption at rest for NID image files (Phase 10/11), changing email or phone after signup (roadmap).

## 3. Registration flow
```mermaid
sequenceDiagram
  actor U as User
  participant W as Web
  participant A as API
  U->>W: account type, email, phone, password, the type's details, CAPTCHA
  W->>A: POST /auth/register {account_type: user | delivery | shop}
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
  Note over A: in ONE transaction re-check that neither identifier is on another account OF THIS TYPE,<br/>INSERT users (UNIQUE (account_type, email_idx) / (account_type, phone_idx)), enrol the method<br/>user -> ACTIVE; delivery / shop -> PENDING_KYC + their profile / shop row
```
- The `registration_token` (JWT, purpose `registration`, 48 h) is the only key to a pending sign-up. Every verification subject is built from the stored pending row (blind index + stored address), never from request input.
- No SMS and no email link. With TOTP (the default) the email and phone are **not** proven: `email_verified_at` stays NULL and `verified_via = totp`. Once Gmail OTP is switched on, the real owner of an address can reclaim it (email claim, admin-reviewed).
- With Gmail OTP, a sign-up for an address that already has an account gets the same limits, the same response and the same verify answers as a free address: a code row is stored but never mailed, and the owner gets "you already have an account".
- If an identifier is on another account at completion, the response is `identifier_in_use` and the pending row is deleted. Several pending registrations may name the same identifiers; the first to complete wins.
- Limits: `/auth/register/totp/confirm` 5 tries per sign-up + 10/10 min per IP; email codes 5 tries per code, resend cooldown, 5 sends/hour per address and per IP; `/auth/register/email-otp/verify` 10/10 min per IP.
- **Account types (Phase 19):** every check above is per account type. The same person may hold one account of each type; an account of another type is invisible to sign-up, sign-in, reset, recovery and email claims (it answers like no account). Captcha counters and reset-code subjects carry the type; email-code send cooldowns stay per mailbox. See `06-SECURITY.md` "Account types".
- **State machine:** the `users` row is created only after the proof: a `user` account directly as ACTIVE (no NID), a delivery / shop account as `PENDING_KYC`. `create_admin.py` marks the bootstrap admin as verified by the operator and audits it as `auth.identifiers_vouched`.

## 4. Lost authenticator (no SMS)
1. **Backup code or another enrolled method** (exists): log in with it, then `POST /me/totp/reenrol` (password + code) → new secret, new backup codes, all other sessions revoked, notification email.
2. **Recovery request** when no proof is left:
   1. `POST /auth/recovery/start {identifier}` + CAPTCHA → always `202`, same body shape. A request is opened only if the account exists, is not BLOCKED, has an admin-**APPROVED** NID, is under the failure limit and has no open request.
      - **Gmail codes on (email mode):** a link goes to the **stored** email. Nothing is ever sent to an address the requester typed.
      - **Gmail codes off (key mode):** the body carries a `recovery_token` for **every** input (a decoy of the same length that is never stored for unknown or refused accounts, so it fails at verify like a wrong factor).
   2. `POST /auth/recovery/verify {token, nid_number, password}`, one try. Factors: NID matches the approved one (blind index), password, account open, plus the mailed link in email mode. Any failure is a single generic `recovery_failed` and counts towards the limit: 3 failed requests per account in 7 days, then new requests are refused (silently, same 202).
   3. All factors pass → `PENDING_ADMIN`. In key mode the owner's inbox gets a warning mail (no token) now. The admin sees factor results (pass/fail, no PII), account age, recent security events, IP/UA, and approves or rejects; never their own request.
   4. **Approved** → in-app notice to the owner; email mode mails the complete and cancel links, key mode mails a warning with no token. Usable after 24 h (`RECOVERY_COOLOFF_HOURS`) for `RECOVERY_WINDOW_HOURS`. The owner can cancel with the mailed link (every device logged out) or in the app (`POST /me/recovery/{id}/cancel`, other devices logged out, the cancelling session kept).
   5. After the cool-off: token + password at `/auth/recovery/complete` → new authenticator secret, proven with a code at `/auth/totp/reenrol/confirm` → new backup codes, all sessions revoked, old backup codes deleted.
3. A request keeps the mode it started in: turning Gmail codes on later does not add the email factor to it.
4. Every step is audited: `recovery.start`, `recovery.factor_failed` (which factor, no values), `recovery.submitted`, `admin.recovery_view`, `admin.recovery_approve|reject`, `recovery.cancel`, `recovery.complete_failed`, `recovery.reenrol_started`, `recovery.expired`. Flow diagram: `03-WORKFLOWS.md` 3a.

### 4b. Email claim (Gmail codes on)
`POST /auth/email-claim/start {email}` + CAPTCHA (always the same 202; a code goes out only when an account holds the address and has not verified it) → `POST /auth/email-claim/verify {email, code}` files one claim per address → admin `GET /admin/email-claims`, approve or reject. Approval is refused (`claim_target_has_open_business`) while the target has open orders, contracts, postings or non-zero ledger balances. A wrong claim code is not a lockout strike on the holder (the claimant is not the holder). Diagram: `03-WORKFLOWS.md` 3c.

### 4c. Admin reset of a user's methods
After an approved NID, with the admin's own fresh authenticator code, never for oneself or another admin: all methods and backup codes are cleared, sessions revoked, the account becomes `PENDING_VERIFY` and the user sets a method up at next login. Audited as `admin.verification_reset`.

## 5. Sessions and devices
- New table `user_sessions` (id = today's refresh-token `family_id`). Every refresh rotation updates `last_seen_at`, IP and UA. The access JWT carries `sid`, and `_load_user` rejects a revoked session at once (one primary-key lookup per request).
- `GET /me/sessions` (current one flagged), `DELETE /me/sessions/{id}` (ownership-checked, with an IDOR test), `POST /me/sessions/revoke-all {keep_current}`. Password change, reset and 2FA re-enrolment revoke all sessions (as today).
- **New device** = a random `ch_device` cookie (httpOnly, 1 year). The server stores its HMAC in `known_devices`. A login from a device not on that list sends an email. IP or user-agent alone is not used, because Bangladeshi mobile IPs change constantly behind CGNAT and would trigger false alarms.
- Emails (bn + en, following profile language): new-device login, password changed/reset, 2FA re-enrolled, backup codes regenerated, recovery started/approved/completed. They contain no codes and no links that log anyone in.

## 6. Infrastructure pieces
- **Rate limiting:** a `RateLimitBackend` interface (`hit(key, limit, window) -> (allowed, retry_after)`) with `MemoryBackend` (tests/dev) and `RedisBackend` (a sliding window in one Lua script, so it is atomic). The `RateLimit(...)` dependency keeps its signature, adds `Retry-After`, and can also key on the identifier's blind index. Production refuses to start without `REDIS_URL`. A `redis:7-alpine` service is added to `docker-compose.yml`.
- **Client IP fix (existing bug):** uvicorn runs `--proxy-headers` without `--forwarded-allow-ips`, so behind the nginx container the client IP is probably nginx's. A setting `trusted_proxies` + uvicorn flag fixes this. IPv6 clients are limited per /64. Per-IP limits stay generous because of CGNAT, and the per-identifier limits and CAPTCHA do most of the work.
- **Gmail codes:** stored as rows in `email_otps` (HMAC only), not in Redis. Redis holds only counters, cooldowns and the per-address daily count.
- **Email:** `EMAIL_BACKEND` = `auto` (smtp when `SMTP_HOST` is set, else console, or disabled in production), `console` (dev: logs only that a mail was sent, writes the full mail to `storage/dev-outbox/`), `memory` (tests), `smtp` (stdlib `smtplib` in a thread, STARTTLS; works with Gmail, Brevo, Resend and SES SMTP; Mailpit on loopback port 1025 skips STARTTLS), `disabled`. Sending retries 3 times with a timeout and never raises. Email is optional unless `email_otp` is enabled: then start-up refuses without SMTP settings.
- **SMS:** removed. There is no SMS code, gateway, setting or template.
- **CAPTCHA:** a `CaptchaVerifier` interface: `disabled` (dev/test default), `turnstile` (server-side `siteverify`). Always required on register, recovery start and email-claim start; on login and password reset, after 3 failures (per IP or per identifier). The frontend loads the Turnstile script directly (no npm package), and the CSP is updated.
- **Delivery after response:** mail is sent from a FastAPI background task after commit, for known and unknown accounts alike, so response time leaks nothing. (A durable outbox is a Phase 7 item.)
- **Key rotation:** `ENCRYPTION_KEYS` = comma list, first = current key (the old `ENCRYPTION_KEY` still works as a one-key list). `python -m app.scripts.rotate_encryption_key [--dry-run] [--batch 500]` re-encrypts every `*_enc` column (`users.email/phone/totp_secret`, `profiles.student_id`, `kyc_submissions.nid/dob`, `shops.trade_license`, `orders.drop_address`, payment `sender/receiver_number`, plus the new tables) with `MultiFernet.rotate`. It commits per batch, can be resumed, and finishes with a verify pass. The procedure goes in `06-SECURITY.md`: add new key first → deploy → run script → verify → remove old key → deploy.

## 7. Data model (migrations `0005_identity_hardening` and `0011_verification_methods`)
| Table | Key columns |
|---|---|
| `pending_registrations` | id, email_enc, email_idx (**not unique**, indexed), phone_enc, phone_idx (not unique), password_hash, full_name, profession, institution_id, department, batch_year, area_id, **totp_secret_enc, verify_method** (0011), ip, created_at, expires_at (+48 h). Dead since Phase 14, kept for the additive migration: email_token_hash, email_token_expires_at, email_verified_at, phone_verified_at |
| `users` (+) | email_verified_at (set only by a Gmail code), phone_verified_at (never set), **verified_via** (0011). Existing UNIQUE indexes stay. `status` gains `pending_verify` (was `pending_2fa`). |
| `user_verification_methods` | id, user_id, method, enrolled_at, last_used_at, disabled_at; UNIQUE(user_id, method) |
| `email_otps` | id, user_id **xor** pending_registration_id (CHECK), subject_idx, purpose, code_hash, expires_at, attempts, consumed_at, created_at, ip |
| `email_claims` | id, email_idx, email_enc, target_user_id, status (`pending_admin / approved / rejected`), reviewed_by, reviewed_at, reject_reason, ip |
| `user_sessions` | id (= family_id), user_id, device_id, ip, user_agent, created_at, last_seen_at, revoked_at, revoked_reason. Backfilled from existing refresh-token families. |
| `known_devices` | user_id, device_hash, first_seen_at, last_seen_at; UNIQUE(user_id, device_hash) |
| `recovery_requests` | id, user_id, status (`started → pending_admin → approved → completed`; or `failed / rejected / cancelled / expired`), email_token_hash, **requester_token_hash** (unique, 0011: the key handed to the requester when Gmail codes are off), factor results (bools), reviewed_by, reviewed_at, reject_reason, usable_after, complete/cancel token hashes, ip, user_agent, created_at, expires_at |
| Redis | `rl:{scope}:{key}`, `fail:{scope}:{key}` (CAPTCHA trigger), Gmail-code cooldown and hourly counters, `eotp-day:{address index}` (daily mail cap), authenticator attempt counters |

A sweep function `sweep_expired_registrations()` (like `sweep_expired_kyc`) deletes expired pending rows. Expired rows are also ignored on read, so correctness does not depend on the sweep running.

## 8. Failure cases
| Case | Behaviour |
|---|---|
| SMTP relay down / slow | Sending retries 3 times in the background, then logs the template, masked address and error type; the user presses "resend" after the cooldown. Authenticator sign-up and login are unaffected. |
| Gmail code arrives after 10 min or twice | Expired codes give `otp_expired`; the user resends and the older code dies. A duplicate delivery carries the same code (harmless). |
| Gmail code in spam / never arrives | Resend (60 s cooldown, 5 an hour); the registration stays valid for 48 h; SPF/DKIM for `MAIL_FROM` (`ENABLE-EMAIL-OTP.md`). |
| User switches device mid-signup | Authenticator setup and the Gmail code both need the original `registration_token`. If lost, register again (the old pending row expires). |
| Phone number held by a squatter or recycled | `identifier_in_use` → support. There is no self-service phone reclaim and no admin "release phone" action yet (open decision in `09`). |
| Two people finish the same email or phone at once | The UNIQUE index decides; the loser gets `identifier_in_use`. |
| Redis unavailable | Auth endpoints that need rate state return 503; read-only browsing is unaffected. |
| Only method is Gmail OTP and the flag is switched off | Login answers `403 no_method_available` (contact support), never a new authenticator on the password alone. |
| Key rotation interrupted | Re-run the script; rows already on the new key are skipped. |
| Owner cancels an approved recovery | Request → `cancelled`, sessions revoked, admin alerted for review. |

## 9. Decisions (Phase 3 questions; items 1 and the SMS parts were superseded 2026-11-30)
1. ~~SMS gateway~~ **Superseded 2026-11-30: SMS removed.** Email: any SMTP relay (Gmail app password, Brevo, SES); optional unless Gmail codes are enabled.
2. **Recovery also requires the password** (recommended: NID numbers are not secret in Bangladesh). If someone has lost the password as well, that becomes an in-person / video check by admin, outside this flow.
3. **Accounts with no APPROVED NID** (delivery / shop still `PENDING_KYC`) have no NID to match: no self-service recovery; they close and re-register after the pending account expires or is closed. **Student / teacher accounts** (Phase 19, decision 33) never have an NID: their recovery is password (+ mailed link while Gmail codes are on) + admin approval + cool-off.
4. **Cooling-off period** after admin approval: 24 h recommended. Should a **second admin** have to approve? Recommended later, once there is more than one admin.
5. **No new Python dependencies** (`redis`, `httpx`, `smtplib` are present). Tests use the in-memory backends; a separate CI job runs the Redis backend tests against a real Redis service. Do you want `fakeredis` instead? I'd skip it.
6. OK to add a `redis:7-alpine` service to `docker-compose.yml`?

## 10. Tests that prove it (all abuse cases)
- Gmail codes (`test_email_otp.py`): 6th attempt fails even with the right code; parallel guesses cannot exceed 5; expired code fails; a code for one purpose or subject fails on another; a used code fails the second time; resend kills the old code; cooldown and hourly limits look the same for unknown addresses; the daily cap is silent and only on the three unauthenticated purposes; a locked account does not consume a correct code.
- Registration (`test_registration.py`): the pending row reserves nothing; both methods complete to `PENDING_KYC`; `identifier_in_use` at completion; a reclaimed address needs the Gmail code.
- Login, reset, enrolment (`test_verification_login_reset.py`, `test_me_verification.py`): any one method works; `no_method_available` when every enrolled method is off; reset never reveals the methods; removing a method needs a code of a different method and never the last one.
- Email claim and admin tools (`test_email_claim.py`, `test_admin_verification.py`): Gmail spelling variants are one subject; open business blocks approval; IDOR on every `{id}` route; the admin cannot reset themselves or another admin.
- Enumeration (`test_captcha_enumeration.py`): register, login, password reset, recovery start and claim start return byte-identical bodies and status codes for existing and unknown identifiers.
- Recovery (`test_recovery.py`): both modes; each wrong factor gives the same generic error; the NID of another user fails; works only after admin approval and the cool-off; cancel by link and in the app; admin cannot approve their own; audit rows carry no PII; a decoy token fails like a wrong factor.
- Config (`test_verification_config.py`): start-up refuses `email_otp` without SMTP, unknown or empty `VERIFICATION_METHODS`. Migration 0011 up and down (`test_migration_0011.py`). `test_no_sms_left` (`test_messaging.py`) keeps SMS out of the code; `test_no_sms_sent_anywhere` (`test_recovery.py`) and `test_old_link_and_sms_routes_are_gone` (`test_registration.py`) cover the flows.
- Sessions, new-device email, rate limits, key rotation and CAPTCHA tests are unchanged from Phase 3.

## 11. Frontend work (summary)
Register wizard: details → choose a method (authenticator card; Gmail card, greyed out while it is off) → code. There is also a `/claim-email` page, a Settings → Security page (methods, backup codes, sessions, "verify your Gmail" banner), a "Lost authenticator" recovery flow (`/recover`), and admin queues for recoveries and email claims. The Phase 3 `/verify-email` page and the SMS step are gone. Every string is added in bn + en, tested at 360 px, in dark and light mode, and with reduced motion.

## 12. Docs and diagrams to update when built
Done in Phase 14: `03-WORKFLOWS.md` (sign-up, login, recovery, email claim, state diagram), `05-DATA-MODEL.md`, `06-SECURITY.md`, `09-ROADMAP...`, `ENABLE-EMAIL-OTP.md`.
