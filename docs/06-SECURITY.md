# Security model

## "Hash" vs "encrypt" — what is stored how
| Data | Stored as | Why |
|---|---|---|
| password | **argon2id** hash | never needs to be read back |
| refresh token, backup codes, recovery tokens (emailed link or the one handed to the requester), device cookie | **HMAC-SHA256** (keyed with `HMAC_KEY`) of a high-entropy random value | DB leak ≠ session theft |
| Gmail one-time codes (`email_otps.code_hash`) | HMAC of (purpose, row id, code), 10 min TTL | the code itself is never stored, never logged |
| TOTP secret, NID number, DOB, phone, email | **Fernet (AES-128-CBC+HMAC) encrypted**, `MultiFernet` so keys can rotate | admin must *read* NID to verify; TOTP needs the secret |
| email/phone/NID uniqueness + lookup | **HMAC-SHA256 blind index** of the canonical form (phone and NID digits in ASCII, whatever keyboard typed them), unique per account type | "1 Gmail + 1 phone = 1 account of each type" without plaintext in an index |
| backup codes | HMAC-hashed, single-use (8 per user) | |
| NID images | private storage (`STORAGE_BACKEND=s3`: the private bucket under `kyc/`, never served by `/media`; local: `STORAGE_DIR/kyc`), random names, magic-byte validated, streamed only to admins through an authenticated endpoint, `no-store`, every view audited and committed before the first byte. Only server-made `kyc/<owner>/<hex>.<jpg|png|webp>` keys are read, written or deleted (`core/storage.py` `KycStorage`) | |
| listing photos (public) | decoded and re-encoded to WebP (EXIF/GPS and appended payloads dropped), random names, kept apart from NID files (`storage/public` or the S3 bucket) | meant to be seen by anyone |

## Controls
- Uploads: 5 MB limit, magic-byte check, 40-megapixel limit before decoding, owner-only, rate limited. `/media` serves only server-generated listing-photo key names, so NID files are unreachable through it.
- **Identity proof (Phase 14):** an account exists only after ONE enabled verification method proves it: the authenticator app (`totp`, default) or a Gmail code (`email_otp`, built, off until `VERIFICATION_METHODS` lists it; `ENABLE-EMAIL-OTP.md`). Unproven sign-ups reserve nothing and vanish after 48 h. **SMS is removed everywhere**: no SMS code, gateway, setting or template remains, and the phone number is collected and uniqueness-checked but never verified. Threat model: `10-IDENTITY-THREAT-MODEL.md`.
- No enumeration: register, login, password reset and recovery start answer the same for known and unknown accounts (a locked account looks like a wrong password); mail goes out after the response.
- Access JWT 15 min, kept **in memory** (not localStorage), bound to a `user_sessions` row (`sid`) that is checked on every request, so logout / "log out that device" / password change take effect immediately. Refresh = httpOnly + SameSite=Strict cookie, rotated every use, **reuse of an old token revokes that session**. `/auth/refresh` and `/auth/logout`, the only routes that act on the cookie alone, also refuse a request whose `Origin` is not the web app (`core/origin.py`, `403 cross_site_request`), unless the browser marks it `Sec-Fetch-Site: same-origin`; every other route needs the in-memory bearer token, which another site cannot send.
- Email to the owner on new-device sign-in (`ch_device` cookie), password change/reset, authenticator re-enrolment and every recovery step.
- Lost authenticator: backup code → self-service re-enrolment; otherwise recovery = NID (admin-approved one; delivery and shop accounts only) + password + account open (+ the mailed link only while Gmail OTP is on), one try, admin approval (not one's own), 24 h cool-off with a cancel option, then re-enrolment with new backup codes and every session revoked. No SMS factor. All steps audited without PII; the mode with email off is described under "Verification methods" below.
- TOTP replay protection (`totp_last_step`), ±1 step window, 5 failed logins → 15 min lock.
- Login and forgot-password accept any ONE enrolled + enabled method (TOTP, Gmail OTP) or a backup code (`services/signin.py`). Wrong codes of every method feed the same lockout counter; a locked account answers `invalid_code` before any check, so a correct code is not consumed. Enrolled methods that are all switched off give `403 no_method_available`, never a new authenticator on the password alone.
- Security settings (`services/verification/enrolment.py`, `/me/verification*`): the overview never contains a secret, code or hash. Adding Gmail OTP needs a code mailed to the stored address (purpose `enrol`) and marks the email verified. Removing a method needs a fresh code of a DIFFERENT enrolled method (a code of the same method or a backup code gives `proof_must_be_other_method`), never removes the last usable one (`last_method`, re-checked under the row lock), revokes every other session and mails the owner. Removing the authenticator wipes its secret, replay step, pending secret and the backup codes, so the zero-method setup path can never hand the old secret back.
- Rate limits: sliding windows in Redis (memory only for tests/dev), per IP (IPv6 per /64) and per identifier blind index; `Retry-After` on 429. Redis errors fail closed (503). Client IP comes from `X-Forwarded-For` only when the direct peer is in `TRUSTED_PROXIES`.
- CAPTCHA (Cloudflare Turnstile) always on register, recovery start and email-claim start; on login and password reset after 3 failures per IP or per identifier (unknown identifiers count too).
- Strict role dependencies on every route; admin creation needs the creator's fresh TOTP; admin actions + PII views written to `audit_logs`.
- The service worker stores the app files and the PUBLIC reference data only (`/areas`, `/institutions`, `/categories`). Never add an authenticated or personal response to its cache (`frontend/vite.config.ts`).
- A write is committed before the response is sent (`Depends(get_db, scope="function")`), so a failed commit is never reported as success.
- Errors (`core/diagnostics.py`): every response has an `X-Request-ID` chosen by the server. An unexpected error answers `500 {detail:{code:"server_error", request_id}}`; its traceback is logged under that id with e-mail addresses, long numbers and rejected input removed. A schema mismatch answers `422 {detail:{code:"validation_error", fields:[{field, code, message}]}}`, never echoing what was sent.
- Startup (`main.run_startup_checks`, `services/readiness.py`): a `SECRET_KEY` / `HMAC_KEY` that is set but shorter than 32 characters, or an `ENCRYPTION_KEY(S)` that is not a Fernet key, stops the API in every environment. A database that is unreachable or not at the migration head stops it in production and is a warning in development; `/health/ready` is 503 until it is fixed. Missing reference data is logged. `make doctor` shows all of it.
- Security headers, CORS allow-list, CI runs `pip-audit`, `npm audit`, gitleaks.
- `.env` and `storage/` are gitignored and excluded from the zip.

## Verification methods (Phase 14)
One method proves identity at sign-up, login, password reset and step-up (`services/verification/`, `signin.py`,
`registration.py`). The authenticator app is the default and can be switched off too (`email_otp` alone is valid); Gmail
OTP is off until `VERIFICATION_METHODS` lists `email_otp`
and SMTP are set (start-up refuses a half-configured switch: `ENABLE-EMAIL-OTP.md`).

**Gmail OTP controls**
- 6 digits from `secrets`; only an HMAC bound to the purpose and the row id is stored; single use; 10 minutes (`EMAIL_OTP_TTL_SECONDS`); constant-time compare; the code goes only into the mail body and is never logged.
- 5 wrong tries per code (`EMAIL_OTP_MAX_ATTEMPTS`), then the code is destroyed. The counter is written on a separate connection, so a rolled-back request cannot refund a try.
- Resend cooldown 60 s and 5 sends an hour per identifier subject and per IP. These limits are keyed on the blind index of the typed identifier, so an unknown address is limited exactly like a known one and a 429 reveals nothing. The hourly per-subject limit is two separate budgets: one for what anyone can start without signing in (sign-up, password reset, email claim) and one for login, step-up and enrol, so anonymous reset or claim sends cannot lock the owner out of login codes.
- Codes are bound to a purpose (`signup`, `login`, `password_reset`, `sensitive_action`, `enrol`, `email_claim`): a code for one act never works for another.
- Mail delivery retries 3 times with a timeout. A retry can overlap a slow first SMTP attempt, so the same code may arrive twice (harmless: both are the same code).
- A silent daily cap of `EMAIL_OTP_PER_ADDRESS_PER_DAY` (20) mails per destination address applies only to the purposes anyone can trigger without signing in (sign-up, password reset, email claim). Over it nothing changes and nothing is sent, with the same answer. Residual risk: an anonymous party can exhaust those three flows for one address for 24 h. Login and step-up mails are exempt, so a stranger cannot stop the owner signing in.
- Password reset by Gmail code keys its limits on the identifier as typed, so the phone and the email of one account cannot be linked through cooldowns; the reset must use the same identifier string as the send.

**Lockout and administration**
- Every wrong code of any method (authenticator, Gmail, backup code) counts on the one `failed_logins` counter. A locked account is refused before any code is checked, so a correct code is not consumed.
- Admins can see `verified_via`, the enrolled methods and their dates, never a secret, hash or code. An admin may reset an account's methods only after an approved NID (delivery / shop; a student / teacher account has none), with their own fresh authenticator code, never for themselves or another admin; the user then sets a method up again at next login (`PENDING_VERIFY`). `verified_via` is kept as history. Admins cannot remove their own authenticator, and admin step-up is authenticator-only. A reset cancels the user's open recovery requests (audited `recovery.cancelled_by_reset`), so a recovery approved earlier cannot re-enrol behind it. Recovery re-enrolment registers the new authenticator as the `totp` method, and the zero-method setup at login never shows a confirmed secret again: it makes a new one.
- Email claims: filing a claim gives the account holding the address an in-app notification (never an email: the mailbox is the contested channel) to verify the address in Security settings, which blocks approval. Approving a claim needs the admin's authenticator code (step-up), like a method reset.
- Production refuses `EMAIL_BACKEND=console` or `memory` (full mails with addresses and links on disk or unbounded in memory); use `smtp`, `auto` or `disabled`.

**Residual risks (written down, not hidden)**
1. *TOTP sign-up does not prove the Gmail address or the phone.* While Gmail OTP is off anyone can register with someone else's email or phone and hold it. Email: once Gmail OTP is on, the real owner proves the mailbox and files an email claim; an admin approves (refused while the squatter's account has open orders, contracts, postings or ledger balances), the squatter account is CLOSED (`email_claimed`; a BLOCKED or SUSPENDED account keeps its status; an NID approval or rejection does not change it; an admin "reopen" leaves a placeholder email, so only phone login remains), and only the email is released, not the phone. **Phones have no equivalent**: a squatter can hold someone's number until an admin acts. Open decision in `09-ROADMAP-AND-OPEN-DECISIONS.md`.
2. *`identifier_in_use` after only a TOTP proof.* Completing a sign-up tells the caller when the email or the phone is already on another account (the Gmail path also reveals phones). It takes a CAPTCHA'd `/auth/register` (10 an hour per IP) and a valid authenticator code, which bounds the oracle but does not remove it. Accepted risk, the user is informed; whether to keep it long-term is an open decision.
3. *Recovery with Gmail OTP off.* The requester gets a recovery key in the response (a decoy for unknown accounts), so the mailbox is not a factor; the factors are NID match, password and an open account, then admin approval and the 24 h cool-off. The owner's inbox gets token-free warning mails at submit and at approval, and the in-app notice has a cancel button. Anyone who knows an identifier can burn the 7-day recovery failure limit (3 failed requests). A request started with email off completes without the email factor even if email is turned on later. The in-app cancel keeps the cancelling session and revokes the others; the cancel mail says so (devices logged out except the one used to cancel).
4. *Email claims:* claimant mails are in Bangla (no stored language).

## Account types (Phase 19)
- One `users` row = one account of one type (`user`, `delivery`, `shop`, `admin`). Every lookup by email or phone is
  scoped by `(identifier, account_type)`: credentials, authenticator (and its replay step), backup codes, refresh-token
  families, lockout counter and password reset belong to the row; captcha failure counters and reset-code subjects carry
  the type. A sign-in, reset, recovery or email claim for one type answers an account of another type exactly like no
  account (same status, body and argon2 work; tests compare the bodies).
- Guards: `require_account_type(*types, approved=)` (`core/deps.py`): `MemberUser` (buy, cart, wishlist, jobs, contracts),
  `SellerUser` (user or approved shop), `CourierUser` (approved delivery), `ShopUser`, `AdminUser`. Wrong type ->
  `403 account_type_forbidden`; not ACTIVE -> `kyc_required`; not approved -> `application_pending|rejected|suspended`.
  Order pages keep their per-order participant checks; admins act on orders only through the admin API.
- NID: only delivery and shop accounts (`/kyc` answers `403 kyc_not_required` to the others); one live NID per
  (account type, NID). The admin KYC queue lists delivery and shop accounts only.
- One browser, one signed-in account: a sign-in of another account revokes the session of the browser's refresh cookie.
- **Trade-off (decision 37): student / teacher accounts are no longer identity-checked.** Anyone with an authenticator
  can open one and buy, sell, post and apply at once. What carries the weight: CAPTCHA and per-IP limits on sign-up,
  one account per Gmail / phone per type (canonicalised), reports, user blocking, admin suspend / block, the audit log,
  and money held by the platform only on the escrow path. Side effect: UNIVERSITY posts open to whoever *declares* that
  university, and PRIVATE posts to whoever signs up with an invited (unproven) email address; before Phase 19 both waited
  for an approved NID. Delivery, shop and admin accounts read public posts only (`postings.sees_beyond_public`), so an
  invited address held by such an account opens nothing. Per-account new-seller limits are not built (only if the owner asks).
- Migration 0012 logs which accounts held several roles and which applications were left behind (ids only, never PII).

## Rules added by the security audit (Phase 10, `SECURITY-AUDIT.md`)
- Every password or one-time-code check reads the account through `accounts.lock_user` (row lock). A signed-in step-up uses `accounts.require_step_up(db, user, method, code, ...)` with any enrolled + enabled method (purpose `sensitive_action`; lockout checked first, replay protection, audited failures, one strike on the shared counter). Admin step-up stays authenticator-only (`accounts.require_totp`). Backup codes are not step-up proof. Do not call `verify_totp` on a user row directly.
- A refresh token rotates once (row lock); the web app serialises refreshes across tabs with a Web Lock. A refresh with no cookie answers `204` (nobody is signed in, nothing is issued); a bad, expired or reused token is still `401`.
- On an order, taking part wins over being an admin. Role endpoints change delivery / shop applications only, never one's own.
- Couriers get `CourierRequestOut` for open orders (items and areas). Transaction ids never go into order history or chat.
- NID uploads are decoded before anything is stored; one live submission per NID per account type and one per account are database indexes.
- `audit_logs` is append-only (ORM guard + PostgreSQL triggers). Admin screens that show personal data write an audit row.
- Production refuses signing keys under 32 characters, insecure cookie or wildcard CORS settings.
- The proxy overwrites `X-Forwarded-For`, sends a content security policy without inline scripts and logs no query strings. A load balancer or TLS terminator in front of it needs `set_real_ip_from` / `real_ip_header`.
- 422 answers carry no submitted values; database errors are logged without parameters; the API access log drops query strings.

## Admin console (Phase 23-4)
- **Who gets in:** every `/admin/*` route depends on `AdminUser` (`deps.admin_user`): an admin account, from an address in `ADMIN_IP_ALLOWLIST` when that list is set (CIDRs; an IPv4 client seen as `::ffff:a.b.c.d` counts as IPv4; a bad entry stops startup), within `ADMIN_REQUESTS_PER_MINUTE`. `tests/test_admin_security.py` walks every registered admin route and checks that a guest gets 401 and a user, delivery or shop account 403. An admin token is refused outside the list on every route, not only `/admin/*` (`deps._load_user`). The list is checked again when an admin session is issued or renewed, and only after both factors, so a wrong password does not reveal it; a sign-in refused there is audited (`admin.ip_refused`, kept although the request fails).
- **Tighter limits:** CSV exports (`AdminExportUser`, `ADMIN_EXPORTS_PER_HOUR`) and personal data (`AdminPiiUser`, `ADMIN_PII_READS_PER_HOUR`: NID details and images, a user's verification methods, reported messages and attachments). A new export or personal-data route uses the matching dependency.
- **Sessions:** the web app signs an admin out after 15 minutes without input (keys, pointer, touch, wheel; polling does not count), with a warning one minute before; the time of the last input is shared by the browser's tabs. The server ends an admin session after `ADMIN_SESSION_HOURS` (12) and refuses to renew one unused for `ACCESS_TOKEN_MINUTES` + `ADMIN_IDLE_MINUTES` (`session_expired`, revoked as `admin_expired` / `admin_idle`). Other account types are unchanged.
- **Authenticator code (step-up)** for: creating an admin; blocking, unblocking or reopening an admin account (`accounts.step_up_if_admin_target`); a payout that takes one payee's last 24 hours to `ADMIN_PAYOUT_STEPUP_AMOUNT` (৳5,000) or more. Without a code the answer is `403 step_up_required` and nothing changes; the web app then asks for the code and sends the same request again. A wrong code is audited (`admin.step_up_failed`) and counts towards the lockout. The payout code is not part of the idempotent request: a retry of a recorded payout gets the recorded answer, and the threshold is checked again under the payee's ledger lock. Marking a payout as not received (`POST /admin/payouts/{id}/fail`) **always** needs the code and a reason; it is audited (`admin.payout_reversed` with amount and reason), the payee is told the amount only (the reason may be internal and is only in admin responses), every admin is notified, and the TrxID stays used. A failed payout does not count towards the 24-hour threshold.
- **Audit log:** append-only; there is no route that changes or deletes it. `GET /admin/audit-logs.csv` exports what the filters show (at most 10,000 rows, `no-store`, spreadsheet-safe cells), and the export is itself audited.
- **HSTS:** the web server sends `Strict-Transport-Security: max-age=63072000; includeSubDomains` (browsers honour it over HTTPS only). The API sends its own when `COOKIE_SECURE` is on.

## Chat, notifications and search (Phase 6, messenger rules Phase 19-2)
- **Membership is the authorisation** for every conversation route, attachment, receipt and live event; message ids from other conversations are not found (also as a reply target). Users cannot create `order` / `contract` / `support` chats, and listing / posting chats are validated against the listing / posting.
- **WebSocket** (`/api/v1/ws`): the first frame carries a **ticket** from `POST /ws/ticket` (32 random bytes, stored hashed in Redis, single use, `WS_TICKET_SECONDS` = 30, bound to the user and the login session). The access token never travels over the socket and nothing is accepted in the URL. A browser `Origin` that is not in `CORS_ORIGINS` is closed with 4403 (cross-site WebSocket hijacking). Session and account are re-checked every `WS_REVALIDATE_SECONDS` (30), so logout or a block can take up to that long to close a socket. **Membership is re-read from the database for every client event** (typing, delivered). Limits: 10 s to authenticate, 5 sockets per user per worker, connects per IP, 40 frames per 10 s, 4 KB per frame (uvicorn `--ws-max-size 65536`), idle close, slow readers dropped. Events are published only after the database commit.
- **Who may talk to whom:** a `direct` chat between strangers is a **message request** (the requester may send `CHAT_REQUEST_MAX_MESSAGES` = 3, no links and no photos, until the other side accepts or answers; a decline is never shown to the requester, who may ask again after `CHAT_REQUEST_COOLDOWN_DAYS` = 30; at most `CHAT_REQUESTS_PER_DAY` = 20 new requests per account). No typing, presence or read receipts leave a request. Delivery accounts are reachable only inside a running order they share (or by admins); answering "no such user" otherwise, so area data and couriers stay admin-only. Nobody starts a direct chat with an admin (`use_support`): the `support` chat is the way to the admin team, who answer as "CampusHaat Admin" (the admin's id and name are not shown to the account).
- **People search** (`GET /people`): display name (a shop's name for shops) + account type + institution for user accounts; never email, phone, NID, address or area. At least 2 characters, 20 results, `PEOPLE_SEARCH_PER_MINUTE`; active accounts only; blocked pairs, admins and (for non-admins) delivery accounts are left out.
- **Abuse:** 30 messages a minute and 30 photos an hour per user (shared across workers, fail closed if Redis is down); 2000 characters; at most 3 links a message; the same long text (or any text with a link) more than 5 times in 10 minutes is refused as `spam_suspected` (only an HMAC of the normalised text is kept in Redis, for 10 minutes); block and report; system messages are final in the ORM and in PostgreSQL. A chat with a blocked, suspended or closed account is **read-only**.
- **Attachments:** images only, re-encoded like listing photos (EXIF/GPS dropped), **encrypted** (below) under random names in private storage (`storage/private`, or the private bucket under `chat/`), served only after a membership check, `private, no-store`.
- **Edits and deletes:** own messages; edits within `CHAT_EDIT_MINUTES` (15) and the earlier text is kept encrypted in `message_revisions`, so an edit cannot hide what was sent from a report. A delete shows "message removed" to everybody at once; the ciphertext is purged after `CHAT_DELETED_RETENTION_DAYS` (30) by the scheduler (`purge_deleted_messages`), except while an open report covers the message.
- **Privacy settings:** read receipts and "online" can be turned off (`/me/chat-settings`). Both work both ways: who hides theirs sees nobody else's.
- **Admin access to chats:** admins cannot list or open private chats. They see (1) `support` chats, which are addressed to them (every opening and answer audited: `admin.support_view`, `admin.support_reply`), and (2) **only the messages a reporter chose** (`report_messages`, up to 20 from one chat the reporter can see), decrypted on demand with a **required reason**, one audit row per message (`admin.reported_message_decrypt`, `admin.reported_attachment_decrypt`, reason in the audit meta). Reported messages show the text before any edit, and a removed message is still shown to the admin.

## Message status and chat privacy (Phase 23-0)
- Receipt events (`message.delivered`, `message.read`) and receipt marks carry ids, a sequence number and a time, never text; the per-message receipt is answered only to the message's sender, and only inside a chat they belong to (`not_a_member` / `message_not_found` like an unknown id).
- Read receipts, online, typing and last seen are reciprocal switches: whoever turns one off stops sending it and stops seeing everyone else's. Requests (pending chats) send no ticks, typing, presence or last seen.

## Report to admin and the footer (Phase 19-3)
- **Who:** `POST /support/reports` needs a signed-in account (`CurrentUser`); guests get a log-in prompt in the dialog and the API answers 401: nothing anonymous is collected. Admins cannot send one (no support chat). The queue (`GET /admin/support/reports`, `/counts`, `PATCH /admin/support/reports/{id}`) is `AdminUser` only, tested for guest, user and shop; an unknown id is 404; an assignee must be an admin account (`assignee_not_admin`, the same answer for an unknown id).
- **Text:** stored encrypted, only as a chat message through `chat._post` (never in `support_reports`, never in the audit log, never in a notification, mail or push). 10 to 1500 characters; control characters and the bidi overrides (U+202A to U+202E, U+2066 to U+2069) are dropped, zero-width joiners stay (Bangla needs them). **Not HTML-escaped on the way in:** escaping belongs where text is shown, and every screen shows it as a React text node (no `dangerouslySetInnerHTML`); a test sends `<script>` and gets it back unchanged and inert. Escaping on input would corrupt the data and double-escape on output.
- **Screenshot link:** optional, plain `https://` with a host that has a dot, at most 300 characters, no credentials, spaces, quotes, angle brackets or backslashes (`report_link_invalid`). It travels inside the encrypted message. Admins see it as text and are not sent to it automatically (an attacker's link is an admin's risk); the chat's own link limit (3) still applies.
- **Abuse:** `SUPPORT_REPORTS_PER_HOUR` (5) per account, shared across workers (honours `RATE_LIMIT_ENABLED`); the same text from the same account (case and spacing ignored) is refused for 24 h (`report_duplicate`, only a keyed hash is kept); the chat's per-minute and link limits apply as well. A retry with the same `client_msg_id` returns the same report.
- **Audit:** `support.report` (category only) and `admin.support_report_update` (status / assignee ids). Reading the text is the existing audited `admin.support_view`. The queue list cannot leak text: its response model has no text field (exact key set tested).
- **Footer:** the feedback link comes from `FEEDBACK_FORM_URL` through `GET /public/config` (no secrets there; the setting must be `https://` or empty, startup refuses anything else), opens with `rel="noopener noreferrer"`, and the address is never printed.

## Console summaries (Phase 19-4)
- `GET /dashboard/user` (`MemberUser`), `/dashboard/shop` (`ShopUser`), `/dashboard/delivery` (`CourierUser`), `/admin/dashboard` (`AdminUser`): read-only and **scoped to the caller** (rows are filtered by the caller's id; the admin summary is aggregate only). They return counts, money (Decimal text) and short series: **no names, emails, phones, NID data, order addresses or message text**. `tests/test_dashboards.py` checks the auth matrix (anonymous 401, every other account type 403 `account_type_forbidden`), that one account never sees another's numbers, that no contact or NID field appears in any payload, and a bounded query count.
- The audit-log endpoint gained filters (account id, target type, dates, offset); it is still `AdminUser` only and read-only.
- The admin's NID review still uses the existing audited, `no-store` image endpoint; the split view adds no new path to a photo.
- Phase 23-4: every NID view is audited **with a reason**. A pending NID is opened to verify it (`reason = "verification"`, whatever is sent); a decided one (approved or rejected) answers `400 reason_required` without a reason (3..200 characters) and writes no audit row, so looking up an old NID is always explained. The photo links in the detail carry the same reason, so each photo view is audited with it too. The detail also shows what the account typed (delivery: vehicle, address, base area; shop: name, address, area), whether the account name matches the NID name, and other submissions of the same NID number (another account type, or rejected before), found through the NID blind index: no NID number is compared in plain text.
- The student summary tells a user how many orders wait for them: it is their own data. Nothing here adds a rule for users beyond Phase 19-1's.

## What a courier sees (Phase 23-2)
Review of this phase, with accepted risks: `docs/SECURITY-AUDIT-DELIVERY.md`.

- Open requests: items and the two areas only, and only inside the courier's service areas. An offer on an order outside them answers `404 order_not_found`.
- Selected, fee not verified: the order without the buyer's note or anyone else's timeline notes (`services/courier.order_out`).
- Assigned: the buyer's note, and the delivery address through `GET /delivery/jobs/{id}/address` only (assigned courier, until delivered, `no-store`, each read audited without the text). No phone numbers: contact is the order chat.
- Courier write routes are rate limited per account.
- Handoff code: only the buyer can read it; the courier gets 5 tries per order (counted outside the rolled-back transaction). It is evidence of a meeting, not of the item's condition, and the courier may deliver without it by giving a reason the buyer and admin see.

## What a shop sees (Phase 23-3)
Review of this phase, with accepted risks: `docs/SECURITY-AUDIT-SHOP.md`.

- A buyer is a first name on the order; the customers report is a first name and a count. No phone numbers: contact is the order chat.
- A shop that is not (or no longer) approved: its items are not shown or orderable, it accepts nothing new, and it can still read its queue and finish accepted orders.
- CSV files in and out are formula-safe; imports are all-or-nothing, own items only, rate limited and audited without contents.
- The public page (`/public/shops/{key}`) has no address, licence, owner or internal id, and masks contact details typed into free text.

## Live socket on another host, and the drop telemetry (Phase 24)

- On Vercel the socket goes straight to the API host (`VITE_WS_BASE`), so it is cross-origin. Nothing about its
  sign-in changes: a single-use ticket (`WS_TICKET_SECONDS`) fetched over same-origin HTTP with the access token, sent
  in the **first frame**, never in the URL (proxies and Cloudflare log URLs). No cookie is sent or needed. The API
  refuses a browser `Origin` outside `CORS_ORIGINS` (close code 4403). HTTP stays same-origin through the rewrite, so
  the refresh cookie stays first-party and `SameSite=Strict` holds.
- `POST /api/v1/telemetry/realtime` is public on purpose: a browser whose session just broke still reports why.
  The body is four bounded numbers or flags (`extra="forbid"`, strict types): close code, attempt, ms connected,
  tab hidden. Rate-limited per IP (`TELEMETRY_PER_IP_PER_MINUTE`). The log line holds those fields only: no user, IP,
  URL or user agent.
- `/health/realtime` reports the broker kind and whether Redis answers. No counts, no users.

## Client address (Phase 24)

`core/net.py` `client_ip` feeds rate limits, the admin IP allowlist (`ADMIN_IP_ALLOWLIST`), Turnstile and the IP in
sessions, recovery requests and audit rows. In order:

1. `EDGE_SECRET` matches `x-origin-secret` (constant-time compare): the last entry of `x-vercel-forwarded-for`. Vercel
   sets the secret from `ORIGIN_SECRET` on every `/api` request, and its `set` replaces a visitor's own header. In
   production a secret shorter than 32 characters refuses to start.
2. `CLIENT_IP_HEADER` (Render: `cf-connecting-ip`, overwritten by Cloudflare). **Only** where the API is reachable
   through that edge alone: on a host without it, anyone could name any address and pass the admin allowlist.
3. `X-Forwarded-For` from `TRUSTED_PROXIES` peers, right-most untrusted hop.
4. The peer.

A value that is not an IP address is skipped. The secret is never logged. If it leaks, an attacker who calls Render
directly can pick the address their requests are counted under (rate limits, allowlist): rotate it in Render and
Vercel together.

## Chat encryption (Phase 19-2)
**Goal:** a copy of the database or of the object storage (a stolen backup, a leaked dump, a curious operator with SQL access) must not reveal what people wrote to each other. **Not** a goal: protecting chats from the running server itself (that would be end-to-end encryption, see below).

**In transit:** TLS only (HTTPS and WSS via the proxy). The socket authenticates with a single-use ticket (above). Live events travel through Redis pub/sub **in plain text** for the moment they are fanned out (nothing is stored there): keep Redis on the private network, password-protected, and use TLS (`rediss://`) when it is on another host.

**At rest** (`core/msgcrypto.py`, `services/chat_keys.py`; only the `cryptography` package's AES-GCM and Fernet, no own cipher):
| Piece | How |
|---|---|
| Data key (DEK) | one random 256-bit key per conversation, `conversation_keys.wrapped_dek`, made when the chat is made |
| Wrapping | `MultiFernet(MESSAGE_MASTER_KEYS)`; `kek_id` = 16-hex fingerprint of the master key that wrapped it (never the key). `KeyWrapper` is the seam for a KMS (wrap / unwrap / rewrap). |
| Message body | AES-256-GCM, fresh random 96-bit nonce per message (and per edit), stored as `body_ct` + `nonce`, `cipher = aes256gcm-v1`, `key_version` = which DEK |
| Associated data | `ch:msg:v1` ‖ conversation id ‖ message id ‖ sender id (zeros for system messages): a ciphertext copied into another chat, another message row or attributed to another sender fails to decrypt instead of showing |
| Edit history | same DEK, AAD + revision number |
| Admins' internal notes (`support_notes`) | same DEK, message AAD with the note id and author + `\|note`, so a note never opens as a message nor a message as a note (tested) |
| Photos | full image and thumbnail each sealed with the DEK (nonce ‖ ciphertext), AAD adds the image index and `full` / `thumb`; files end in `.enc` |
| Cache | unwrapped DEKs only, in process memory, 5 minutes, 4096 entries; never plaintext |
| Tampering | a failed tag raises an error; the API never shows garbage |

**Keys:** `MESSAGE_MASTER_KEYS` (comma list, newest first) from the environment / secret store; `make secrets` prints one. The API **refuses to start in production** when it is missing, has an entry that is not a Fernet key, or reuses `ENCRYPTION_KEY(S)` (a leak of one must not open the other). Development without the variable uses a fixed development key (never in production).

**Rotation** (no message is re-encrypted): put the new key first (`MESSAGE_MASTER_KEYS=<new>,<old>`), restart, run `python -m app.scripts.rotate_message_keys --dry-run`, then without `--dry-run` (re-wraps one row per conversation, batched, safe to re-run, ends with a check that every DEK opens with `<new>` alone), then remove `<old>`. Keep `<old>` in the offline key backup until every database backup made before the rotation has expired.

**Backup:** the database backups contain only ciphertext and wrapped keys. Back up `MESSAGE_MASTER_KEYS` **separately** (password manager / sealed envelope, two people), never next to the dumps. Lose the keys and every chat is unreadable for good; keep them with the dumps and the encryption protects nothing.

**After migration 0013** (it encrypts existing rows and drops the plaintext column): PostgreSQL keeps old row versions until vacuum, so run `VACUUM FULL messages;` once (SQLite: `VACUUM`). Photos sent before 0013 stay plaintext `.webp` files (development data only; there was no production data); delete them if a development database ever held real chats.

**Search:** the server never searches message text: it cannot (ciphertext) and it should not keep a word index (a blind index of tokens leaks which messages share words and how often, and Bangla tokenisation would make it worse). The conversation list is filtered by names and context labels; the app searches the history already loaded on the device.

**What this does not protect against:** the running API (it holds the keys to answer requests), an attacker with both a database copy and `MESSAGE_MASTER_KEYS`, live events in Redis, and the devices of the people chatting. Metadata stays readable: who talks to whom, when, how long a message is (GCM does not hide length), which chats are requests.

**End-to-end encryption (open decision, `09` decision 35):** a Signal-style upgrade would give every device a key pair, encrypt each message to the recipients' devices and leave the server only ciphertext. The schema keeps room for it (`messages.cipher`, `messages.key_version`, `conversation_keys.version`): new chats could use a new `cipher` value while old ones stay readable. The cost: admins could no longer read reported messages or support chats (the reporter's device would have to forward plaintext, which can be forged unless "message franking" is added), order / contract disputes lose the chat as evidence, a new phone or browser sees no history without a key backup or device-to-device sync, a lost device loses its history, and server-side spam / link checks stop working. That is why it was not built.

**Account closure:** closing, blocking or suspending an account makes its chats read-only for the others; history stays (it is the other person's too, and evidence in orders and contracts). Deleting an account's data on request needs a decision about the other side's copy (open, `09`).

## Push, notifications and search (Phase 6)
- **Web Push SSRF:** the browser hands the server a URL to POST to, so only `https` on port 443 of known push services (`PUSH_ALLOWED_HOSTS`) is accepted, redirects are not followed, and the endpoint and keys are encrypted at rest. A subscription belongs to one login session: logged-out or expired sessions get nothing and are deleted; a shared browser moves to whoever subscribes last.
- **Nothing personal leaves the app:** emails and pushes carry an order number or a count, never message text, names, numbers, addresses or the admin's rejection reason. In-app desktop notifications (opt-in) show the sender's name only, never the text.
- **Search:** queries are normalised to letters and digits (no SQL wildcards), bound as parameters; posting visibility is part of the SQL.

## Notification targets (Phase 23-0)
- A notification stores a registry **kind** and an entity **UUID**, never a URL or path. `notify()` refuses an unknown kind or
  a malformed id; routes are built by the server from fixed templates and are always same-origin paths (tested for every kind
  and account type). The browser never builds a link from payload text.
- Opening (`POST /notifications/{id}/open`) re-checks access with the same rules as the target's own endpoint (order
  participants, contract parties, posting visibility, conversation membership, admin-only queues); a missing or forbidden
  target answers `{route: null}` (a normal 200, so no console error), without saying which.
- All notification routes are scoped to the signed-in user: another person's id answers 404 `notification_not_found`, exactly
  like an unknown id (IDOR tests). Rate limited (`notifications_read` 240/min, `notifications_write` 120/min per IP).
- The new-request notice (Phase 23-2) carries the order number only: no areas, names or addresses, and it goes only to
  couriers who could see that request in their list.

## Own listings and view counts (Phase 23-1)
- Every change goes through `services/listings.py`, which locks the row and checks `seller_id`; a bulk action checks each id. Someone else's paused, deleted or removed listing answers `404 listing_not_found`, exactly like an id that does not exist (`403 not_your_listing` only for one on show).
- Category, university and district ids are checked to exist before a listing is created or changed.
- New listings and copies: at most 30 an hour per account, on top of the per-address limits (each one stores photos).
- An admin takedown (`removed`) cannot be undone, deleted around or copied by the seller, and its photos cannot be deleted or reordered (they are the evidence); only an admin restores it. Takedown and restore are audited. A deleted listing's photos are frozen too, so a restore brings back what was deleted.
- Paused and deleted listings are visible to their seller only; removed ones to nobody (the seller reads the takedown reason in their own list).
- Views: one per visitor per day. Stored as an HMAC of day + listing + member id, or address + browser for guests; no id, address or browser name is kept, and rows are purged. At most 20 counted views per address, listing and day. The seller's and admins' visits do not count.
- Photos of a deleted listing stay at their unguessable URL for 30 days (restore), then the files are removed.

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

## What a guest can read (Phase 15)
This is a privacy boundary: a guest answer is built field by field (`schemas/public.py`, `services/public_view.py`) and never from a members' model. `tests/test_guest_access.py` and `e2e/tests/k-guest-browsing.spec.ts` assert the exact key sets.

| Route (no token) | Answer | Limit per IP / min |
|---|---|---|
| `GET /public/postings` | PUBLIC + open posts: `id`, `post_type`, `title`, `description_excerpt` (about 140 characters), `skills` (≤ 6), `budget_min`, `budget_max`, `institution_name`, `created_at`, `proposal_count` (`0` / `1–5` / `5+`) | 120 |
| `GET /public/postings/{id}` | the same + `requires_login`; every other post is `404 posting_not_found`, exactly like an unknown id | 120 |
| `GET /listings`, `/listings/by-category` | product fields, photos, university, district. No `seller_id`, `shop_id`, `area_id`, `attributes` | 240 (shared) |
| `GET /listings/{id}` | the same + `seller` {`first_name`, `rating`, `rating_count`}; only active or sold listings | 240 |
| `GET /public/sitemap.xml`, `/public/robots.txt` | public pages and products on sale; never a job post or a person | 30 / 60 |

- Member profiles and reviews (`/users/{id}`, `/users/{id}/reviews`) need a login: they carry full names and user ids.
- Phone numbers (Bangladeshi mobile, Latin or Bangla digits) and email addresses typed into titles, descriptions, skills and the other free-text fields are replaced with `[…]` for guests.
- Guest job search matches titles and skills only, so hidden description text cannot be guessed through it. There is no area filter on the guest board.
- Anti-scraping: pages of at most 24, at most 480 results deep (`guest_page_limit`), per-IP limits, ids are UUIDs. Guest lists carry `Cache-Control: public, max-age=30` + `Vary: Authorization`; every other answer stays `no-store`.
- One address, two shapes: a listing route without a token gives the guest answer; with a bad token it gives 401 (the web app then refreshes), never silently the guest one.
- **Until the account is ACTIVE** a signed-in account reads PUBLIC posts only (and its own). Since Phase 19 a student / teacher account is ACTIVE right after sign-up (no NID), see "Account types" below. Its university and email address are only what it typed (the authenticator method proves neither), so reading (list and detail) opens no UNIVERSITY or PRIVATE post. Chat is unchanged (known limit 16). Archived and draft listings are 404 for guests.

## Rotating ENCRYPTION_KEY
1. `make secrets`, copy the new `ENCRYPTION_KEY` value.
2. In `.env`: `ENCRYPTION_KEYS=<new>,<old>` (newest **first**). While set it replaces `ENCRYPTION_KEY`: new data is written with `<new>`, both keys can read.
3. Restart every API worker.
4. `make rotate-key ARGS=--dry-run` (counts values per column), then `make rotate-key`. It re-encrypts every `*_enc` column in batches, commits per batch, skips values already on `<new>`, and can be re-run after an interruption. It ends with a verify pass and exits non-zero if anything is still unreadable with `<new>`.
5. `ENCRYPTION_KEYS=<new>` → restart. Keep `<old>` in the offline backup until every database backup made before step 4 has expired; those backups need it.

`HMAC_KEY` cannot be rotated this way: the blind indexes (email/phone/NID uniqueness) and token hashes are derived from it (roadmap).

## Known limits (be honest)
1. With the authenticator (default) sign-up proves neither the Gmail address nor the phone, and the phone is never verified; see "Verification methods" below. Changing the email or phone later is not built yet (roadmap); when it is, it must repeat the proof.
2. Recovery of a delivery / shop account needs an admin-approved NID; one still waiting for NID review has no self-service recovery (by decision). A student / teacher account recovers with its password (+ the mailed link while Gmail codes are on), an admin's approval and the cool-off: weaker, because there is no NID to match (decision 33). A user who lost the password too needs an in-person / video check outside the app.
3. Keep `ENCRYPTION_KEY` / `HMAC_KEY` backed up outside the server. `HMAC_KEY` rotation is not built.
4. NID images are not encrypted by the app. With `STORAGE_BACKEND=s3` they rely on the bucket staying private and on the provider's encryption at rest (turn on default encryption / SSE for the bucket); with local storage, use an encrypted volume. Anyone holding the S3 keys can read them, so keep those keys as secret as `ENCRYPTION_KEY`.
5. Bangladesh NID data is personal data — follow the Personal Data Protection law/rules in force; get legal advice before launch.
6. Listing photo URLs are cached for a year, so a deleted photo can survive in browser or proxy caches. Photo contents are not moderated.
7. The 5 MB limit is applied after the request body has been received; nginx caps bodies at 12 MB, so do not expose the API without it.
8. (Removed in Phase 14: there is no SMS gateway any more.)
9. Mailbox takeover: someone who controls the victim's mailbox and knows the NID and the password still needs an admin to approve a recovery, and the real owner gets 24 h, an in-app notice and an email to cancel. That is a delay, not a guarantee — admins must read the recent-events list before approving.
10. Email is sent from in-process background tasks after the response (3 attempts, 20 s timeout each): a crash in that moment loses the message (the user presses "resend"). A durable outbox is still to be built (roadmap).
11. The bKash integration was built from the public docs and tested against a fake built from their samples, **not** against the real sandbox (no credentials yet). Work through the sandbox checklist above before turning `api` on. Calls to bKash happen inside the DB transaction that holds the payment/order row locks (≤ 30 s timeout); if the commit fails after bKash captured, the payment stays INITIATED and Query (return page, IPN or poll) settles it.
12. Chat content is stored unencrypted in the database and is not moderated; photos are not scanned. There is no admin view of a whole order chat for disputes (roadmap).
13. Browser push was tested up to the push service (real `pywebpush` encryption with the HTTP call faked, and the service worker with an injected push); delivery through Google / Mozilla / Apple has **not** been tried.
14. Guest masking covers email addresses and Bangladeshi mobile numbers. It does not recognise street addresses, handles, spelled-out numbers or text inside photos, and the guest listing search still matches the unmasked description (a number someone already knows can be confirmed). Public posts and listings are public: say so to sellers.
15. The per-IP guest limits count a whole campus behind one address together.
16. A posting chat still uses the older rule (`postings.can_see`): an account whose NID is not approved, holding a post's id and its poster's id, can open a chat on a PRIVATE post that invites its (possibly unproven) email address, or a UNIVERSITY post of the university it declared, and sees the title. It cannot read the post.

## Account self service (Phase 23-1)
- Deactivate and delete-request need the password **and** a fresh code of an enrolled method; both are rate limited, audited and only for `user` accounts. A wrong password counts towards the account lockout.
- Deactivating hides every listing that names the seller (on sale and sold out), revokes every session and clears the refresh cookie. A deactivated account's chats are read-only for others and it gets no email or push.
- Profile photos are decoded and re-encoded (EXIF, GPS and appended payloads dropped) and served, like listing photos, without sign-in at a random address that does not contain the account id. A replaced or removed photo's file is deleted. Admin accounts have no profile and get `403`.
- The university is self-declared; it can move once in 30 days and each change is audited.
