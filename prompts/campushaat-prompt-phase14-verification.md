# Phase 14 — "Either/or" verification: Google Authenticator now, Gmail OTP plug-in later (NO SMS)
**Model:** Opus 5.5 or Fable 5.2 — use **plan mode** (this touches login, sign-up and password reset)
**Install first:** `superpowers` (writing-plans, TDD, verification-before-completion)

## Role
You are an application-security engineer and senior FastAPI/React developer. You change authentication carefully: every change has a test, no existing security control is weakened, and you show evidence.

## Goal
Change account verification from "TOTP only" to a **pluggable "verify with ONE of the available methods"** system.
- Methods the product wants: **(1) Google Authenticator (TOTP) — enabled now**, **(2) Email OTP sent to the user's Gmail — build the plug-in but keep it DISABLED until I switch it on**. **SMS is NOT used anywhere** (this replaces the SMS part of Phase 3; remove SMS from that plan).
- A user can pass verification with **any one** enabled method (their choice), for: account verification at sign-up, login 2-step, and forgot-password. Later they can add the other method in settings.
- Turning Gmail OTP on later must be **a config change + SMTP credentials only — no code or DB migration** at that time.

## Current state (read the code first, don't assume)
`backend/app/api/routers/auth.py` (register → TOTP setup → `/totp/confirm`, two-step `/login` + `/login/totp`, `/password/reset` via TOTP or backup code), `core/security.py` (pyotp, replay guard `totp_last_step`, backup codes, Fernet + HMAC blind index), `models/user.py` (`User.status`: PENDING_2FA → PENDING_KYC → ACTIVE …), `frontend/src/pages/auth/AuthPages.tsx` (3-step Register, Login, Forgot password), `docs/03-WORKFLOWS.md`, `docs/06-SECURITY.md`. Tests in `backend/tests/test_auth_flow.py`.

## Design to implement (adjust only with a written reason)
1. **Method registry** `app/services/verification/`: `base.py` defines `VerificationMethod` (`key`, `is_enabled()`, `begin(user, purpose)`, `verify(user, purpose, proof)`, `is_enrolled(user)`), `totp.py` (wraps today's logic — behaviour unchanged), `email_otp.py` (full implementation, disabled by default), `registry.py` (`enabled_methods()`). Purposes: `signup`, `login`, `password_reset`, `sensitive_action`.
2. **Config flags** in `core/config.py` + `.env.example`: `VERIFICATION_METHODS=totp` (comma list; later `totp,email_otp`), `EMAIL_OTP_ENABLED` derived from the list, SMTP settings (`SMTP_HOST/PORT/USER/PASSWORD`, `MAIL_FROM`; provider-agnostic, e.g. Brevo/Resend/SES/Gmail-app-password), `EMAIL_OTP_TTL_SECONDS=600`, `EMAIL_OTP_MAX_ATTEMPTS=5`, `EMAIL_OTP_RESEND_COOLDOWN=60`. App must start fine with email settings empty while the method is disabled; if it is enabled with missing SMTP settings, fail at startup with a clear message.
3. **Data model** (one Alembic migration, additive): `user_verification_methods(user_id, method, enrolled_at, last_used_at, disabled_at)` unique per (user, method); `email_otps(id, user_id, purpose, code_hash, expires_at, attempts, consumed_at, created_at, ip)`; `users.email_verified_at` (nullable) and `users.verified_via` (nullable string). Migrate existing users: every user who already confirmed TOTP gets a `totp` row. Account state `PENDING_2FA` is renamed (migration + enums + frontend) to `PENDING_VERIFY` = "has not yet proven identity with any one method".
4. **Sign-up flow** (frontend + backend): step 1 details → step 2 **"Choose how to verify"** card list showing only enabled methods (today just Google Authenticator; Gmail card is rendered but hidden/“coming soon” when disabled — controlled by `/auth/methods` endpoint, not hard-coded) → step 3 method-specific proof → backup codes screen (TOTP users) → continue to NID. Email-OTP path: 6-digit code, hashed (HMAC) at rest, single use, 10 min, 5 attempts then invalidated, resend cooldown, max 5 sends/hour/user and per IP, constant-time compare, generic responses (no account enumeration), email text in bn + en with the code never logged.
5. **Login:** after password, show the methods **this user has enrolled and that are currently enabled**; user picks one (default = last used). Same lockout/rate-limit rules as today across all methods (a shared failure counter, so alternating methods does not give extra guesses).
6. **Forgot password:** any enrolled+enabled method, or a backup code. Reset revokes all refresh tokens (as today). Email OTP for reset must not reveal whether the email exists.
7. **Settings → Security page:** list methods (enrolled / not enrolled), "Add Google Authenticator", "Add Gmail OTP" (when enabled), "Remove method" (never allow removing the last one; re-verify with another method before removing), regenerate backup codes, active sessions.
8. **Email ownership:** when email OTP succeeds set `email_verified_at`. For TOTP-only users keep `email_verified_at = NULL` and expose a "Verify your email" prompt once Gmail OTP is enabled later (do not block them). Document the residual risk (TOTP does not prove ownership of the Gmail address) in `docs/06-SECURITY.md`.
9. **Gmail rule stays:** one Gmail + one phone = one account (canonical Gmail: dots, `+tag`, `googlemail.com`). Phone is collected and uniqueness-checked but **never verified by SMS**; state this plainly in the UI copy and docs.
10. **Admin:** can see which method a user verified with (not secrets), can reset a user's methods after NID check (audited), and cannot see OTP codes or TOTP secrets.

## Security constraints (must hold)
No weakening of argon2id/Fernet/HMAC rules, replay protection, lockouts, rate limits; no secrets/codes in logs; email-sending failures must not leak whether an address exists; use a background send with timeout and retry; OTP only valid for the purpose and user it was issued for; all new endpoints have explicit auth dependencies and IDOR tests.

## i18n / UI
All strings in `en.json` and `bn.json`. Mobile-first at 360 px, dark + light, accessible (labels, focus, 6-box OTP input with paste support and `autocomplete="one-time-code"`), loading/error states using the shared error pattern. Method cards use the existing design tokens.

## Tests (write first, TDD)
- Registry: with `VERIFICATION_METHODS=totp` the email method is not offered and `/auth/email-otp/*` returns 404/`method_disabled`.
- With `VERIFICATION_METHODS=totp,email_otp` (use a fake mailer backend in tests): sign-up via email OTP only; via TOTP only; login with either; forgot-password with either; wrong/expired/reused OTP; 5-attempt invalidation; resend cooldown; shared lockout across methods; cannot remove last method; migration of existing TOTP users; enumeration resistance (same response for unknown email).
- Frontend Vitest/Playwright: method chooser shows only enabled methods; sign-up and login happy paths for TOTP; with email enabled, full email-OTP path using a mail-capture (e.g. MailHog/Mailpit in docker-compose dev profile).

## Verification (show evidence)
`make lint test build` output; Playwright run + screenshots (390 px / 1280 px, bn/en, dark/light) of method chooser, OTP entry, login method picker, security settings; updated `docs/03-WORKFLOWS.md` (mermaid for sign-up/login/reset with the method choice), `docs/06-SECURITY.md`, `docs/01-REQUIREMENTS.md` (req. #9 now "TOTP or Email OTP, no SMS"), `.env.example`, and a short `docs/ENABLE-EMAIL-OTP.md` ("set these 6 variables, restart, done").

## Done when
Today: sign-up/login/reset work with Google Authenticator exactly as before, the UI is method-agnostic, Gmail OTP code exists, is tested, and is OFF. Flipping the flag + SMTP settings enables it with zero code changes.
