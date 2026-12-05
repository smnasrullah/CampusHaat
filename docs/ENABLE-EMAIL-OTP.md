# Enabling Gmail (email) one-time codes

Gmail OTP is fully built and **off by default**. Turning it on is configuration only: no migration, no code change.
(The authenticator app, `totp`, is the default; it can be switched off too, and `VERIFICATION_METHODS=email_otp` alone
is a valid configuration. Design: `10-IDENTITY-THREAT-MODEL.md`, flows: `03-WORKFLOWS.md`.)

## 1. Set these in `.env`
```
VERIFICATION_METHODS=totp,email_otp
SMTP_HOST=smtp.gmail.com            # your SMTP relay
SMTP_PORT=587                       # STARTTLS
SMTP_USER=you@gmail.com
SMTP_PASSWORD=<16-character app password>
MAIL_FROM="CampusHaat <no-reply@your-domain>"
```
`EMAIL_BACKEND` can stay `auto`: it resolves to `smtp` as soon as `SMTP_HOST` is set (and to `disabled` in production,
`console` elsewhere, when it is empty). Set `EMAIL_BACKEND=smtp` only if you want to be explicit. `MAIL_FROM` must be an
address your SMTP account may send as; the placeholder `no-reply@example.invalid` counts as not set.

Then restart the API (and the `notifier` worker, which sends the other mails with the same settings).

Optional tuning (defaults shown, `config.py`): `EMAIL_OTP_TTL_SECONDS=600`, `EMAIL_OTP_MAX_ATTEMPTS=5`,
`EMAIL_OTP_RESEND_COOLDOWN=60`, `EMAIL_OTP_SENDS_PER_HOUR=5`, `EMAIL_OTP_PER_ADDRESS_PER_DAY=20`.

## 2. What happens when something is missing
The API refuses to start, and the error names the settings: in any environment when `email_otp` is on but
`EMAIL_BACKEND` resolves to `disabled`, and for missing SMTP settings in production, or whenever the backend resolves to
`smtp` (a local Mailpit on port 1025 needs no `SMTP_USER` / `SMTP_PASSWORD`, see 4). With the SMTP settings missing
and `ENV=production` it reads:
```
RuntimeError: email_otp needs email to be sent, but EMAIL_BACKEND resolves to disabled (set EMAIL_BACKEND=smtp or auto with SMTP_HOST, or remove email_otp from VERIFICATION_METHODS); email_otp needs SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM (or remove email_otp from VERIFICATION_METHODS)
```
With `SMTP_HOST` set but not the rest: `email_otp needs SMTP_USER, SMTP_PASSWORD, MAIL_FROM (or remove ...)`.
An unknown name (`VERIFICATION_METHODS=totp,sms`) or an empty list is refused the same way. A plain
`VERIFICATION_METHODS=totp` needs no mail setup at all: production starts without SMTP and only logs a warning that
security notifications are not emailed.

## 3. Before real users: the sender's domain
Gmail codes are only useful if they reach the inbox. Publish SPF and DKIM (and ideally DMARC) for the domain in
`MAIL_FROM` at your mail provider; without them codes land in spam. Only unauthenticated flows (sign-up, password reset,
email claim) are capped per destination address (`EMAIL_OTP_PER_ADDRESS_PER_DAY`), which also protects the sender's reputation.

## 4. Trying it locally first
Development has two options.
- **Console outbox (works as is).** With `ENV=development`, `VERIFICATION_METHODS=totp,email_otp` and no `SMTP_HOST`, the
  backend resolves to `console`: nothing is sent, each mail is written to `backend/storage/dev-outbox/` and you read the
  code there. This is what the browser tests use (`12-TESTING-AND-CI.md`).
- **Mailpit** (a local mail catcher): `docker compose --profile dev up -d mailpit`, then `SMTP_HOST=localhost`,
  `SMTP_PORT=1025`; the inbox is http://localhost:8025. STARTTLS is skipped only for port 1025 on `localhost`,
  `127.0.0.1` or `mailpit`, so a real relay can never be downgraded. Leave `SMTP_USER` and `SMTP_PASSWORD` empty:
  Mailpit has no login, so none is attempted, and outside production the start-up check does not ask for them on that
  host and port (it still asks for `MAIL_FROM`). This works with `email_otp` on as well as for the other mails.

## 5. What users see after switching on
- **Sign-up:** the "Gmail code" card becomes selectable next to the authenticator. A code is mailed to the address typed at
  sign-up; entering it creates the account with `email_verified_at` set.
- **Existing authenticator users:** a "verify your Gmail" banner appears (Security settings, add Gmail code). Proving the
  stored address adds Gmail OTP as a second method; they can then use either one to log in, reset the password and
  confirm payout-account changes. The banner is never blocking.
- **Login and "forgot password":** accounts with Gmail OTP get a method picker (last used first); the forgot page offers every
  enabled method and a backup code without saying which the account has.
- **Email claims become available** (`/claim-email`): the real owner of an address that someone else registered
  with the authenticator only can prove the mailbox by code and file a claim for an admin (Admin, Email claims).
- **Recovery** of a lost authenticator gains the email-link factor (`03-WORKFLOWS.md`, 3a).
- **Claim notice:** when someone files a claim on an address, the account holding it gets an in-app notification (never
  an email: the mailbox is the contested channel) asking them to verify the address in Security settings. Once they do,
  the claim can no longer be approved.
- **Send limits:** each address has two hourly budgets of `EMAIL_OTP_SENDS_PER_HOUR` codes: one for what anyone can start
  without signing in (sign-up, password reset, email claim) and one for login, step-up and adding the method. Anonymous
  reset or claim requests therefore cannot use up the owner's login codes.
- Admin step-up (creating admins, resetting a user's methods, approving an email claim) stays authenticator-only.

## 6. Switching it off again
Remove `email_otp` from `VERIFICATION_METHODS` and restart. Accounts whose only method is Gmail OTP then get
`403 no_method_available` at login (contact support; an admin can reset their methods after an approved NID). They are
never offered a new authenticator on the strength of the password alone.
