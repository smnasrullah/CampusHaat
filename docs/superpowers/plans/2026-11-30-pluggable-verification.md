# Pluggable "verify with ONE method" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace "email link + SMS + TOTP" identity proof with a method registry where any ONE enabled method (TOTP now, Gmail OTP built but OFF) proves identity at sign-up, login, password reset and step-up. Remove SMS everywhere.

**Architecture:** A `VerificationMethod` interface in `app/services/verification/`, with `TotpMethod` (wrapping today's pyotp, replay and backup-code logic unchanged) and `EmailOtpMethod` (DB-backed hashed codes), selected by `VERIFICATION_METHODS`. Routers stay HTTP-only. They call the registry and never pyotp directly. One additive Alembic migration (0011) creates every table the email method and the email-claim flow will ever need, so enabling Gmail OTP later is env-only.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, Alembic, Pydantic v2, pyotp, argon2, Fernet/HMAC (existing). React 19 + TS, TanStack Query, react-i18next, Vitest, Playwright. Mailpit (docker image, dev profile only).

**Spec:** `prompts/campushaat-prompt-phase14-verification.md` plus the decisions below. Executors read both.

## Decisions taken with the user (2026-11-30), overriding the spec where they differ

The spec's "current state" is out of date. Today sign-up = email LINK + SMS code, then TOTP (`services/registration.py`). Recovery = email link + SMS + NID + password + admin + cool-off (`services/recovery.py`). Production refuses to start without SMTP and BulkSMSBD. `users.email_verified_at` already exists. Supersedes `docs/09` decisions #7 and #8.

1. **Sign-up while Gmail OTP is off = TOTP only, plus "reclaim".** `email_verified_at` stays NULL for TOTP sign-ups. Once Gmail OTP is on, the real owner of an address can prove it by email OTP and file an **email claim**. An admin reviews it, and approval releases the address from the unverified squatter account (account CLOSED, audited). The `email_claims` table ships in 0011.
2. **Recovery:** the SMS factor is dropped. Factors are NID match + password + account open (+ email link only when Gmail OTP is enabled), then admin approval + 24 h cool-off as today. With email off, the requester gets a recovery token in the response (a decoy token for unknown accounts) and uses it for verify and complete.
3. **Notification email is optional:** production may start without SMTP. The `EMAIL_BACKEND=auto` default resolves to `disabled` and startup logs a warning. Startup FAILS only if `email_otp` is in `VERIFICATION_METHODS` and the SMTP settings are missing.

## Written adjustments to the spec's design (each with its reason)

- **Extra purposes `enrol` and `email_claim`** besides `signup, login, password_reset, sensitive_action`. Reason: a code issued to remove a method or to enrol must not be usable for a different act (OTP bound to purpose).
- **`email_otps.user_id` is nullable, plus `pending_registration_id` (nullable), with a CHECK that exactly one is set.** Reason: at sign-up no `users` row exists yet. Today's design creates the user only after proof, and that is kept so unproven sign-ups never occupy an email/phone.
- **Extra columns in 0011:** `pending_registrations.totp_secret_enc`, `pending_registrations.verify_method`, `recovery_requests.requester_token_hash`, and table `email_claims`. Reason: all of these are needed by the TOTP sign-up path, by email-off recovery, or by the reclaim flow that turns on with the flag. One migration now means no migration later.
- **Admin step-up stays TOTP-only** (`admin.py` create-admin). Reason: admins are created with TOTP; an email inbox is a weaker factor for the highest-privilege act. Wallet payout step-up accepts any enrolled method.
- **Password reset never reveals which methods an account has.** The forgot page offers every enabled method + backup code. Reason: enumeration resistance (spec §6).
- **E2E email path reads the existing file outbox** (`storage/dev-outbox`, `e2e/support/outbox.ts`) instead of Mailpit. Mailpit is added to the docker-compose `dev` profile for humans. Reason: the Playwright suite already captures mail this way; a second capture mechanism adds infra without adding coverage.
- **Unused columns are kept** (`pending_registrations.email_token_*`, `phone_verified_at`, `users.phone_verified_at`). Reason: the migration must be additive. Dropping them goes into a `docs/09` follow-up.

## Global Constraints

- Python 3.12, async SQLAlchemy 2.0. Datetimes via `UTCDateTime` / `utcnow()`. Never edit migrations 0001–0010; add `0011_verification_methods.py`.
- Routers = HTTP only. Logic lives in `app/services/verification/*`, `registration.py`, `recovery.py`, `accounts.py`.
- Every new route has an explicit auth dependency (`CurrentUser` / `current_user_any` / `AdminUser`, or documented public + `RateLimit`). Every `{id}` route gets an IDOR test.
- Errors are `AppError` with a stable `code`. Each new code gets an `errors.<code>` key in BOTH `frontend/src/i18n/en.json` and `bn.json` (use the `campushaat-i18n` skill).
- Config defaults: `VERIFICATION_METHODS=totp`, `EMAIL_OTP_TTL_SECONDS=600`, `EMAIL_OTP_MAX_ATTEMPTS=5`, `EMAIL_OTP_RESEND_COOLDOWN=60`, `EMAIL_OTP_SENDS_PER_HOUR=5` (applies per user AND per IP).
- Email OTP: 6 digits from `secrets`, HMAC at rest (`otp_hash`), single use, 10 min, 5 attempts then invalidated, constant-time compare (`same`), code never logged.
- No SMS code remains: `send_sms`, BulkSMSBD, `services/otp.py`, `SMS_*`/`BULKSMSBD_*` settings, SMS templates, `/register/phone/*`.
- Shared lockout: every wrong code of any method calls `accounts.register_failure(db, user)` (the `failed_logins` / `locked_until` counter).
- UI: 360 px, dark + light, reduced motion, Bangla default. Tokens from `src/index.css` only. OTP input = 6 boxes, paste support, `autocomplete="one-time-code"`.
- No demo/fake data. Tests create users through the API (`tests/helpers.py`).
- Not a git repo today (`git status` → "not a git repository"). Task 0 settles this. Commit steps apply once it is one.
- Definition of done: `make lint test build` green with output shown, docs updated, no TODO without a `docs/09` entry.

## Review Focus

1. **Enrolled-but-disabled lock-in:** a user whose only method is `email_otp` logs in after the flag is switched off. Expected: `403 no_method_available` (contact support). NEVER a fresh TOTP setup on the strength of the password alone. Test in Task 6.
2. **Reset/claim send limits must look the same for unknown accounts:** cooldown and hourly limits for `password_reset` / `email_claim` are keyed on the blind index of the canonical identifier, not on `user.id`, so a `429` is equally likely for unknown emails. Test in Task 4.
3. **Gmail spelling variants:** `A.B+x@googlemail.com` and `ab@gmail.com` share one OTP subject, one cooldown, one claim. Test in Task 9.
4. **Lockout while a valid email code is outstanding:** a locked user who types the correct email code gets `invalid_code`, and the code is NOT consumed (same as TOTP today). Test in Task 6.
5. **Removing a method with a code from the same method:** `remove email_otp` proven by an email code is refused with `proof_must_be_other_method`, and a backup code is refused as proof for removal. Test in Task 7.

---

### Task 0: Baseline and version control

**Files:** none

- [ ] **Step 1:** Ask the user whether to `git init` + make a baseline commit (CLAUDE.md asks for small commits; the folder is not a repo). Do not init without a yes.
- [ ] **Step 2:** Run `make lint test build` (see the `windows-test-commands` memory for the venv path and slow suites). Record pass counts in the task log. Expected: all green. If not, stop and report: nothing below may be blamed on pre-existing failures.

---

### Task 1: Config flags and startup checks

**Files:**
- Modify: `backend/app/core/config.py`, `backend/app/main.py` (startup check), `.env.example`
- Test: `backend/tests/test_verification_config.py`

**Interfaces:**
- Produces on `Settings`: `verification_methods: str = "totp"`. Property `enabled_methods -> tuple[str, ...]` (lower-cased, de-duplicated, order kept). Property `email_otp_enabled -> bool`. Fields `email_otp_ttl_seconds: int = 600`, `email_otp_max_attempts: int = 5`, `email_otp_resend_cooldown: int = 60`, `email_otp_sends_per_hour: int = 5`. `email_backend: Literal["auto","console","memory","smtp","disabled"] = "auto"`, `smtp_host: str = ""` (was a Brevo default). Property `resolved_email_backend -> str`: `auto` → `smtp` if `smtp_host` else (`disabled` if env=production else `console`). Method `verification_problems() -> list[str]`.
- Removes: `sms_*`, `bulksmsbd_*`, `otp_max_sends`, `otp_minutes`, and the `EMAIL_BACKEND=smtp` / `SMS_BACKEND=bulksmsbd` lines in `production_problems()`.
- `KNOWN_METHODS = ("totp", "email_otp")` lives in `config.py` (the registry imports it).

- [ ] **Step 1: Write failing tests**

```python
def test_default_is_totp_only():
    s = Settings(_env_file=None)
    assert s.enabled_methods == ("totp",) and s.email_otp_enabled is False

def test_list_parsing():
    assert Settings(_env_file=None, verification_methods=" TOTP, email_otp ,totp").enabled_methods == ("totp", "email_otp")

def test_unknown_or_empty_method_is_a_problem():
    assert "VERIFICATION_METHODS" in " ".join(Settings(_env_file=None, verification_methods="sms").verification_problems())
    assert Settings(_env_file=None, verification_methods="").verification_problems()

def test_email_disabled_needs_no_smtp_even_in_production():  # decision 3
    s = Settings(_env_file=None, env="production", **PROD_OK)
    assert s.resolved_email_backend == "disabled"
    assert not any("SMTP" in p or "EMAIL" in p or "SMS" in p for p in s.production_problems())

def test_email_otp_enabled_without_smtp_fails_with_clear_message():
    p = Settings(_env_file=None, env="production", verification_methods="totp,email_otp", **PROD_OK).verification_problems()
    assert any("email_otp needs SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM" in x for x in p)

def test_email_otp_enabled_with_smtp_is_fine():
    assert Settings(_env_file=None, env="production", verification_methods="totp,email_otp", smtp_host="h", smtp_user="u", smtp_password="p", mail_from="CampusHaat <a@b.c>", **PROD_OK).verification_problems() == []

def test_app_refuses_to_start_when_verification_misconfigured(settings):
    settings(verification_methods="totp,email_otp", email_backend="smtp", smtp_host="")
    with pytest.raises(RuntimeError, match="email_otp needs"):
        run_startup_checks()  # the function main.py's lifespan calls
```
`PROD_OK` = a module dict with the production secrets/cookie/redis/captcha values `production_problems()` already demands. `mail_from` must be non-default (not `example.invalid`) to count as set.

- [ ] **Step 2:** `cd backend && pytest tests/test_verification_config.py -q` → FAIL (attributes missing).
- [ ] **Step 3:** Implement the settings above, and `run_startup_checks()` in `main.py`, which raises `RuntimeError("; ".join(problems))` for `verification_problems()` in every env (plus the existing production checks). When `resolved_email_backend == "disabled"`, log one WARNING: `"email is disabled: security notifications are not emailed (set SMTP_HOST to enable)"`. Rewrite the `.env.example` email section: delete the SMS block, add the 6 variables from `docs/ENABLE-EMAIL-OTP.md` (Task 14) commented with "OFF until you switch it on".
- [ ] **Step 4:** Run the new tests plus `tests/test_security.py` (it covers `production_problems`) → PASS. Fix its expectations only where they asserted SMS/SMTP requirements, which decision 3 removes.
- [ ] **Step 5:** Commit `feat(config): VERIFICATION_METHODS flag, optional email, no SMS settings`.

---

### Task 2: Migration 0011, models, PENDING_2FA → PENDING_VERIFY

**Files:**
- Create: `backend/alembic/versions/0011_verification_methods.py`, `backend/app/models/verification.py`
- Modify: `backend/app/models/{enums.py,user.py,identity.py,__init__.py}`, `backend/app/core/deps.py:77,91`, `frontend/src/store/auth.ts:11`, `frontend/src/i18n/{en,bn}.json` (`pending_2fa` key → `pending_verify`)
- Test: `backend/tests/test_migration_0011.py`

**Interfaces (produces):**
- `AccountStatus.PENDING_VERIFY = "pending_verify"` replaces `PENDING_2FA`. Doc comment: "has not yet proven identity with any one method".
- `class UserVerificationMethod(Base, IdMixin)`, table `user_verification_methods`: `user_id` FK CASCADE, `method: String(20)`, `enrolled_at`, `last_used_at | None`, `disabled_at | None`, `UniqueConstraint("user_id","method")`.
- `class EmailOtp(Base, IdMixin)`, table `email_otps`: `user_id | None` FK CASCADE, `pending_registration_id | None` FK CASCADE, `subject_idx: String(64)` (blind index used for limits and lookup, see Review Focus 2), `purpose: String(20)`, `code_hash: String(64)`, `expires_at`, `attempts: int = 0`, `consumed_at | None`, `created_at`, `ip | None`. `CheckConstraint("(user_id IS NULL) <> (pending_registration_id IS NULL)")`. Index on `(subject_idx, purpose)`.
- `class EmailClaim(Base, IdMixin, TimestampMixin)`, table `email_claims`: `email_idx`, `email_enc` (Fernet; the claimant's address for the result mail), `target_user_id` FK CASCADE, `status: enum EmailClaimStatus(pending_admin, approved, rejected)`, `reviewed_by | None`, `reviewed_at | None`, `reject_reason | None`, `ip | None`.
- `User.verified_via: String(20) | None`. `PendingRegistration.totp_secret_enc: Text | None`, `PendingRegistration.verify_method: String(20) | None`. `RecoveryRequest.requester_token_hash: String(64) | None unique`.
- Migration data steps: `UPDATE users SET status='pending_verify' WHERE status='pending_2fa'`. For each user with `totp_confirmed_at IS NOT NULL`, insert a `user_verification_methods(totp, enrolled_at=totp_confirmed_at)` row and set `verified_via='totp'`. The downgrade reverses the status rename and drops the new objects. Check first whether 0001 created a CHECK constraint on `accountstatus` (it uses `native_enum=False`). If it did, recreate it with the new value inside a `batch_alter_table`.
- `deps.py`: `PENDING_VERIFY` → `forbidden("verification_required")` (the code was `totp_setup_required`; rename the i18n key too).

- [ ] **Step 1: Write failing tests** (alembic on a temp SQLite file via `alembic.command`, no shared DB):

```python
def test_upgrade_backfills_totp_rows_and_renames_status(tmp_path):
    url = f"sqlite+aiosqlite:///{tmp_path/'m.db'}"
    upgrade(url, "0010")
    insert_raw_user(url, status="active", totp_confirmed_at=T0)     # confirmed TOTP
    insert_raw_user(url, status="pending_2fa", totp_confirmed_at=None)
    upgrade(url, "0011")
    rows = select_all(url, "user_verification_methods")
    assert [(r.method, r.enrolled_at) for r in rows] == [("totp", T0)]
    assert sorted(select_col(url, "users", "status")) == ["active", "pending_verify"]
    assert select_col(url, "users", "verified_via") == ["totp", None]  # ordered as inserted

def test_downgrade_restores_pending_2fa(tmp_path): ...  # upgrade 0011 → downgrade 0010 → status 'pending_2fa', tables gone

def test_method_unique_per_user_and_otp_subject_check(db): ...  # IntegrityError for a duplicate (user, method); for an EmailOtp with both or neither owner
```
`insert_raw_user` writes the minimum NOT NULL columns with `encrypt_str`/`blind_index` of a placeholder string (not demo data: a throwaway file DB).

- [ ] **Step 2:** `pytest tests/test_migration_0011.py -q` → FAIL.
- [ ] **Step 3:** Implement the models + migration, update `enums.py`, `deps.py`, `store/auth.ts`, the i18n keys, and `grep -rn "PENDING_2FA\|pending_2fa"` across backend/frontend/e2e (docs are Task 14) until only migrations 0001/0011 mention it.
- [ ] **Step 4:** Run `pytest tests/test_migration_0011.py tests/test_auth_flow.py -q` → the migration tests PASS. auth_flow may still fail on the registration flow; that is expected until Task 5. Record which.
- [ ] **Step 5:** Commit `feat(db): 0011 verification methods, email otps, email claims; PENDING_VERIFY`.

---

### Task 3: Mailer (retry + timeout), email templates, SMS removal, Mailpit

**Files:**
- Modify: `backend/app/core/messaging.py`, `backend/app/services/templates.py`, `docker-compose.yml` (dev profile), `e2e/support/outbox.ts`
- Delete: `backend/app/services/otp.py`, `backend/tests/test_otp_abuse.py` (its email equivalents land in Task 4)
- Test: `backend/tests/test_messaging.py`

**Interfaces:**
- Produces: `async def send_email(to, template, subject, body, meta=None, *, attempts: int = 3, timeout: float = 20.0) -> None`. Each attempt is `asyncio.wait_for(deliver_email(...), timeout)`, with backoff 1 s then 4 s (injected via a module-level `_sleep = asyncio.sleep` so tests patch it). After the last failure it logs `"email %s to %s failed after %d attempts: %s"` with `mask_email` and the exception TYPE only. It never raises.
- `deliver_email` honours `resolved_email_backend`. `disabled` → drop silently (debug log of template + masked address).
- Template `email_otp` in `templates.email(name, lang, code=..., minutes=..., purpose_label=...)`: bn + en subject/body. The body states that CampusHaat never asks for the code by phone. Template `email_claim_result` (approved/rejected) and `email_claim_released` (to nobody: the squatter account has no proven address; only an in-app notification). Remove `templates.sms`.
- Mailpit: service `mailpit` (image `axllent/mailpit`, ports `127.0.0.1:8025:8025`, `127.0.0.1:1025:1025`, `profiles: [dev]`). `.env.example` notes `SMTP_HOST=localhost SMTP_PORT=1025` for local trial. `_smtp_send` must skip `starttls` when `smtp_port == 1025` and `smtp_host in ("localhost","127.0.0.1","mailpit")` (Mailpit has no TLS; restricted to loopback so production cannot downgrade). **Ask the user before adding the image** (CLAUDE.md: ask before adding a dependency).
- `outbox.ts`: delete `smsCode`/`emailLinkToken`; add `emailOtp(to: string): Promise<string>` matching template `email_otp`.

- [ ] **Step 1: Failing tests:** `test_send_retries_then_succeeds` (deliver fails twice → 3 calls, one outbox message). `test_send_gives_up_without_raising_and_logs_no_body` (caplog has no code digits, no full address). `test_timeout_counts_as_a_failure` (deliver sleeps > timeout). `test_disabled_backend_sends_nothing`. `test_email_otp_template_bn_and_en_contain_code_and_minutes`. `test_no_sms_left`: `import app.core.messaging as m; assert not hasattr(m, "send_sms")`, and `grep` over `app/` for `bulksms|send_sms` returns nothing (subprocess-free: walk files with `pathlib`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Remove every `send_sms` / `otp.issue` call site (registration and recovery get rewritten in Tasks 5 and 8; until then mark them `raise NotImplementedError` only inside those two modules, never in a route left reachable after Task 8).
- [ ] **Step 4:** `pytest tests/test_messaging.py -q` → PASS.
- [ ] **Step 5:** Commit `refactor(messaging): retrying email sender, email_otp template; remove SMS`.

---

### Task 4: Verification core: base, TOTP, email OTP, registry

**Files:**
- Create: `backend/app/services/verification/{__init__.py,base.py,totp.py,email_otp.py,registry.py}`
- Modify: `backend/app/services/totp_reenrol.py` (`check_second_factor` moves into `totp.py`; re-export it for existing callers during the transition, deleted by Task 7)
- Test: `backend/tests/test_email_otp.py`, `backend/tests/test_verification_registry.py`
- Conftest: add fixture `email_otp_on(settings)` → `settings(verification_methods="totp,email_otp", email_backend="memory")`. Add helpers `h.email_code(to: str) -> str` (last `email_otp` meta code to that address) and `h.no_email_code(to) -> bool`.

**Interfaces (produces; later tasks use these exact names):**

```python
class Purpose(StrEnum): SIGNUP="signup"; LOGIN="login"; PASSWORD_RESET="password_reset"; SENSITIVE_ACTION="sensitive_action"; ENROL="enrol"; EMAIL_CLAIM="email_claim"

@dataclass(frozen=True)
class Subject:                    # whom a code is for
    user: User | None = None
    pending: PendingRegistration | None = None
    subject_idx: str = ""         # blind index of the canonical email (limits key)
    email: str = ""               # plaintext destination, never logged

class VerificationMethod(Protocol):
    key: str
    def is_enabled(self) -> bool: ...
    async def is_enrolled(self, db, user: User) -> bool: ...
    async def begin(self, db, subject: Subject, purpose: Purpose, *, ip_key: str, bg: BackgroundTasks) -> dict: ...
    async def verify(self, db, subject: Subject, purpose: Purpose, proof: str) -> bool: ...  # False = wrong; raises AppError for expired/attempts/disabled
```
- `TotpMethod.begin` returns `{}` (nothing to send). `verify` accepts only the current TOTP (`verify_totp` with `totp_last_step`, updating it). Backup codes are NOT a method: `registry.verify_backup_code(db, user, code) -> bool` (moved from `check_second_factor`, consumes it).
- `EmailOtpMethod.begin` → `{"resend_after": int}`. Order: cooldown `set_nx(f"eotp-cd:{subject_idx}:{purpose}", ttl=cooldown)` → `too_many("otp_cooldown")`. Then `kv.hit(f"eotp-sub:{subject_idx}", sends_per_hour, 3600)` and `kv.hit(f"eotp-ip:{ip_key}", sends_per_hour, 3600)` → `too_many("otp_send_limit")`. These are always on, regardless of `RATE_LIMIT_ENABLED`. Then set `consumed_at` on older live rows of the same subject+purpose, insert a row with `code_hash = otp_hash(f"email:{purpose}", str(row.id), code)`, and `bg.add_task(send_email, ...)`. When `subject.user is None and subject.pending is None` (an unknown account), it runs the SAME limit calls and inserts nothing.
- `EmailOtpMethod.verify`: newest live row (`consumed_at IS NULL AND expires_at > now`) for subject + purpose, else `bad_request("otp_expired")`. Then an atomic `UPDATE email_otps SET attempts = attempts + 1 WHERE id=:id AND attempts < :max` → if 0 rows: set `consumed_at`, `bad_request("otp_attempts_exceeded")`. Compare with `same()`; on success set `consumed_at`.
- `registry.enabled_methods() -> list[VerificationMethod]` (config order). `registry.get(key, *, require_enabled=True) -> VerificationMethod` (unknown or disabled → `not_found("method_disabled")`). `registry.all_methods() -> list[VerificationMethod]`. `registry.enrolled_enabled(db, user) -> list[MethodState]` where `MethodState(key, enrolled_at, last_used_at)` is ordered by last_used desc. `registry.mark_used(db, user, key)`. `registry.enrol(db, user, key)` (upsert; clears `disabled_at`; sets `verified_via` if None).
- Dependency `require_method(key)` in `registry.py` for routes: 404 `method_disabled`.

- [ ] **Step 1: Failing tests** (`test_email_otp.py`, calling the service with a real DB session; users created via `h.register`):

```python
async def test_code_is_hashed_at_rest_and_single_use(email_otp_on, db, user):
    await M.begin(db, subj(user), Purpose.LOGIN, ip_key="ip1", bg=bg); code = h.email_code(user.email)
    row = (await db.execute(select(EmailOtp))).scalar_one()
    assert code not in row.code_hash and len(row.code_hash) == 64
    assert await M.verify(db, subj(user), Purpose.LOGIN, code) is True
    with pytest.raises(AppError, match="otp_expired"): await M.verify(db, subj(user), Purpose.LOGIN, code)

async def test_code_bound_to_purpose_and_user(...)   # LOGIN code fails for PASSWORD_RESET and for another user → otp_expired
async def test_expires_after_600_seconds(kv_clock/now patch)  # +601 s → otp_expired
async def test_five_wrong_then_even_right_code_fails(...)   # 5×False, then right code → otp_attempts_exceeded
async def test_parallel_wrong_guesses_get_at_most_five_tries(...)  # asyncio.gather 10 verifies on separate sessions → attempts == 5 (skip on SQLite if not serialisable; run in test-pg)
async def test_resend_cooldown_60s_and_new_code_kills_old(...)
async def test_five_sends_per_hour_per_subject_and_per_ip(...)  # 6th → otp_send_limit, for both keys
async def test_unknown_subject_hits_the_same_limits(...)  # Review Focus 2: 6th begin() with Subject(subject_idx=idx_of_unknown) → otp_send_limit, no row, no mail
async def test_code_never_logged(caplog, ...)  # no 6-digit code, no full address in records
async def test_method_disabled_by_default(client):  # VERIFICATION_METHODS=totp
    assert registry.get("email_otp", require_enabled=False).is_enabled() is False
    with pytest.raises(AppError, match="method_disabled"): registry.get("email_otp")
```
`test_verification_registry.py`: `test_totp_verify_behaviour_unchanged` (replay of the same step is refused, drift ±1 accepted). `test_backup_code_single_use`. `test_enrolled_enabled_hides_disabled_methods` (user enrolled in both, flag off → only totp). `test_enrol_is_idempotent_and_sets_verified_via_once`.

- [ ] **Step 2:** Run both files → FAIL.
- [ ] **Step 3:** Implement the package exactly per the interfaces.
- [ ] **Step 4:** Run → PASS. Run `pytest tests/test_auth_flow.py -k "replay or backup" -q`. It must still pass: TOTP behaviour is unchanged.
- [ ] **Step 5:** Commit `feat(verification): method registry with TOTP and email OTP (off by default)`.

---

### Task 5: Sign-up with a method choice

**Files:**
- Modify: `backend/app/services/registration.py` (rewrite), `backend/app/api/routers/auth.py` (register routes, `/auth/methods`, `/auth/email-otp/send`, `/auth/config`), `backend/app/schemas/api.py`
- Modify: `backend/tests/helpers.py` (`register()` = TOTP path; new `register_email(client, n=None)`), `backend/tests/test_registration.py` (rewrite), `backend/tests/test_auth_flow.py` (only where it drove link/SMS)
- Test: `backend/tests/test_registration.py`

**Interfaces:**
- `GET /auth/methods` (public, `RateLimit(120, 600)`) → `{"methods": [{"key": "totp", "enabled": true}, {"key": "email_otp", "enabled": false}]}`, listing every `KNOWN_METHODS` key in config order.
- `POST /auth/register` (body unchanged, captcha + limit unchanged) → 202 `{registration_token, expires_at, methods: [enabled keys]}`. It sends NOTHING. `RegistrationStarted.resend_after` is removed.
- `POST /auth/register/method` `{registration_token, method}` → for `totp`: `{totp_uri, totp_secret}` (secret stored once on `pending.totp_secret_enc`; repeat calls return the same secret; `verify_method="totp"`). For `email_otp` (requires enabled): it acts like `/auth/email-otp/send` with purpose signup and returns `{resend_after}`. If the address already belongs to a user, it mails `reg_already` instead of a code and returns the same body.
- `POST /auth/register/totp/confirm` `{registration_token, code}` → `TokenOut` (+ `backup_codes`). 5 tries per pending row (KV `reg-totp-att:{id}`). On success, `_complete(db, p, via="totp")`.
- `POST /auth/register/email-otp/verify` `{registration_token, code}` (`require_method("email_otp")`) → `TokenOut` without backup codes. `_complete(via="email_otp")` sets `email_verified_at`.
- `POST /auth/email-otp/send` `{purpose: "signup"|"login"|"password_reset", registration_token?|mfa_token?|identifier?}` (`require_method("email_otp")`, `RateLimit(20, 600)`). Signup branch here; login/reset in Task 6. → `{"resend_after": int}`.
- `_complete(db, p, request, *, via: str) -> User`: the existing clash check + `begin_nested` insert. Creates `User(status=PENDING_KYC, kyc_deadline=now+kyc_grace_days, verified_via=via, email_verified_at=now if via=="email_otp" else None, phone_verified_at=None, totp_secret_enc=p.totp_secret_enc if via=="totp", totp_confirmed_at/totp_last_step for totp)`, `registry.enrol(user, via)`, backup codes for totp, `issue_session`, audit `auth.register` with `via`. Clash keeps today's `conflict("identifier_in_use")` + delete the pending row.
- Remove routes `/register/email/verify`, `/register/email/resend`, `/register/phone/*`, `/register/status`. Keep `/auth/totp/confirm` for PENDING_VERIFY users (Task 6).
- `/auth/config` drops `otp_minutes`, adds `email_otp_minutes = ttl//60`.

- [ ] **Step 1: Failing tests (`test_registration.py`):**
  - `test_methods_endpoint_lists_both_with_email_disabled` → `[{"key":"totp","enabled":True},{"key":"email_otp","enabled":False}]`.
  - `test_signup_with_totp_only_reaches_pending_kyc` → 202 sends no message (`messaging.outbox == []`); method totp; confirm → 200 with 8 backup codes; `/me` status `pending_kyc`. DB: `verified_via=="totp"`, `email_verified_at is None`, `phone_verified_at is None`, one `totp` method row.
  - `test_no_user_row_before_proof` → after register + method (no confirm), `users` count unchanged.
  - `test_register_totp_confirm_five_tries` → 6th try with the right code → `otp_attempts_exceeded`.
  - `test_email_otp_routes_404_when_disabled` → `/auth/register/email-otp/verify`, `/auth/email-otp/send`, method=`email_otp` → 404 `method_disabled`.
  - `test_signup_via_email_otp_only(email_otp_on)` → code from the outbox → 200, no backup codes, `email_verified_at` set, `verified_via=="email_otp"`, no `totp` row, `totp_secret_enc is None`.
  - `test_email_signup_for_taken_address_sends_reg_already_and_same_body(email_otp_on)` → identical JSON for taken/free; taken gets `reg_already`, no `email_otp` code.
  - `test_one_gmail_one_account_canonicalised` → `a.b+x@googlemail.com` after `ab@gmail.com` → `identifier_in_use` at confirm (TOTP path).
  - `test_registration_token_required_and_bound` → a token from registration A cannot confirm B (code from A's secret → `invalid_code`); bad token → `registration_expired`.
  - `test_unverified_registration_expires_after_48h` (kept from today, adapted).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Update `helpers.register` (register → method totp → confirm with `next_code`; same return dict) so the other ~25 test files keep working unchanged.
- [ ] **Step 4:** `pytest -q` (full backend) → PASS except the login/reset/recovery tests that Tasks 6/8 own. List them.
- [ ] **Step 5:** Commit `feat(auth): sign-up chooses one verification method; no SMS, no link`.

---

### Task 6: Login and forgot password with any enrolled method

**Files:**
- Modify: `backend/app/api/routers/auth.py` (`/login`, `/login/verify`, `/login/totp` alias, `/password/reset`, `/totp/confirm`), `backend/app/schemas/api.py`, `backend/app/services/accounts.py` (new `status_after_verify`)
- Test: `backend/tests/test_auth_flow.py` (existing, must stay green), `backend/tests/test_verification_login_reset.py` (new)

**Interfaces:**
- `POST /auth/login` → `MfaRequired {mfa_token, methods: [{key, last_used_at}], default_method}` (`default_method` = most recently used). If the user has **zero** enrolled methods (PENDING_VERIFY) → today's setup payload (TOTP if enabled; with only email enabled: `{setup_token, methods:["email_otp"]}`). If the user has enrolled methods but **none enabled** → `forbidden("no_method_available")` (Review Focus 1).
- `POST /auth/login/verify` `{mfa_token, method: "totp"|"email_otp"|"backup_code", code}` → `TokenOut`. Locked → `invalid_code` before any check (the code is not consumed). Wrong → `register_failure` → `unauthorized("invalid_code")`. Right → reset the counter, `registry.mark_used`, session, audit `auth.login` with `method`.
- `POST /auth/login/totp` → kept as a thin alias: if the code looks like a backup code → `backup_code`, else `totp`.
- `/auth/email-otp/send` login branch: `mfa_token` → the user must have `email_otp` enrolled → else `bad_request("method_not_enrolled")`.
- `POST /auth/password/reset` `{identifier, method: "totp"|"email_otp"|"backup_code" = "totp", code, new_password}`. Same generic `invalid_code` for unknown / not enrolled / locked / wrong. Same success side effects as today.
- `/auth/email-otp/send` reset branch: `identifier` → ALWAYS 202 `{"resend_after": cooldown}`. `Subject.subject_idx = blind_index(_canonical(identifier))`. It sends only when the user exists AND has `email_otp` enrolled and enabled.
- `accounts.status_after_verify(db, user)`: PENDING_VERIFY → ACTIVE if the user has an APPROVED KYC, else PENDING_KYC with a fresh deadline. Used by `/auth/totp/confirm` and by Task 7's enrol.

- [ ] **Step 1: Failing tests (`test_verification_login_reset.py`)**, each `email_otp_on` unless noted:
  - `test_login_lists_only_enrolled_and_enabled_methods` → TOTP-only user: `["totp"]`. A user with both: both, with `default_method` = last used.
  - `test_login_with_email_otp` / `test_login_with_totp_still_works` / `test_login_with_backup_code`.
  - `test_shared_lockout_across_methods` → alternate 2 wrong totp + 3 wrong email → locked (`max_failed_logins=5`); the next right code of either → `invalid_code`.
  - `test_locked_user_right_email_code_not_consumed` (Review Focus 4) → after `lockout_minutes` it still works.
  - `test_enrolled_only_email_then_flag_off_gives_no_method_available` (Review Focus 1, flag off by `settings(verification_methods="totp")`) → 403 `no_method_available`. `users.totp_secret_enc` stays None.
  - `test_reset_with_email_otp_revokes_all_refresh_tokens`.
  - `test_reset_send_same_response_for_unknown_known_and_unenrolled` → identical status + body; only the enrolled user gets mail.
  - `test_reset_wrong_expired_reused_email_code` → `invalid_code` / `invalid_code` (expired is masked as generic in reset) / `invalid_code`.
  - `test_email_code_for_login_not_valid_for_reset`.
  - Not flagged: `test_login_verify_email_otp_404_when_disabled`.
- [ ] **Step 2:** Run → FAIL. `test_auth_flow.py` login/reset tests must still be green after Step 3.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pytest tests/test_auth_flow.py tests/test_verification_login_reset.py tests/test_captcha_enumeration.py tests/test_sessions.py -q` → PASS.
- [ ] **Step 5:** Commit `feat(auth): login and password reset with any enrolled method, shared lockout`.

---

### Task 7: Security settings API and generalised step-up

**Files:**
- Modify: `backend/app/api/routers/auth.py` (`me_router`), `backend/app/services/accounts.py` (`require_totp` → `require_step_up`), `backend/app/services/payouts.py:41`, the wallet payout schema, `backend/app/services/totp_reenrol.py` (drop the re-export)
- Create: `backend/app/services/verification/enrolment.py`
- Test: `backend/tests/test_me_verification.py`

**Interfaces:**
- `accounts.require_step_up(db, user, method: str, code: str, request, action) -> User`: like today's `require_totp` (lock, audit on failure, `register_failure`) for any enrolled+enabled method, purpose `SENSITIVE_ACTION`. `require_totp` remains as `require_step_up(..., "totp", ...)` for admin only.
- Wallet payout body: add `verify_method: Literal["totp","email_otp"] = "totp"`; `totp_code` keeps its name (rename = docs/09 follow-up).
- `GET /me/verification` (`current_user_any`) → `{methods: [{key, enabled, enrolled, enrolled_at, last_used_at}], email_verified: bool, verified_via, backup_codes_left: int}`.
- `MeOut.email_verified: bool` added.
- `POST /me/verification/email-otp/send` `{purpose: "enrol"|"sensitive_action"}` (`CurrentUser`, `require_method`) → `{resend_after}`.
- `POST /me/verification/email-otp/enrol` `{code}` → enrols `email_otp`, sets `email_verified_at`, audit `auth.method_enrolled`, mail `method_added`. This is the "Verify your email" action.
- `POST /me/verification/totp/start` `{proof_method, code}` → users without TOTP: step-up with the existing method → pending secret → `TotpSetupInfo` (purpose `totp_enrol`). Users WITH TOTP → `bad_request("method_already_enrolled")` (re-enrol keeps its existing route).
- `POST /me/verification/totp/confirm` `{setup_token, code}` → enrol totp, backup codes if the user has none → `{backup_codes: list[str] | None}`.
- `POST /me/verification/{method}/remove` `{proof_method, code}`: `proof_method == method` or `backup_code` → `bad_request("proof_must_be_other_method")`. Last enrolled method → `bad_request("last_method")`. Removing totp clears `totp_secret_enc`, `totp_confirmed_at`, `totp_last_step`, backup codes. Sets `disabled_at`. Revokes other sessions (`keep=current`). Mail `method_removed`. `{method}` not in KNOWN_METHODS → 404.
- `POST /me/backup-codes/regenerate` `{proof_method, code}` → TOTP-enrolled users only → `{backup_codes}`.

- [ ] **Step 1: Failing tests:**
  - `test_verification_overview_never_contains_secrets` → the response JSON has no `totp_secret`, no code hash.
  - `test_cannot_remove_last_method` → `last_method`.
  - `test_remove_needs_proof_from_other_method` (Review Focus 5) → same-method proof and backup code refused; email proof removes totp (`email_otp_on`).
  - `test_email_only_user_adds_totp_then_gets_backup_codes`.
  - `test_totp_user_adds_gmail_sets_email_verified`.
  - `test_enrol_code_cannot_be_used_as_step_up` (purpose binding).
  - `test_wallet_step_up_with_email_otp` / `test_wallet_step_up_wrong_code_counts_towards_lockout`.
  - `test_me_email_otp_routes_404_when_disabled`.
  - `test_routes_require_auth` → each new `/me/verification*` route without a token → 401.
  - IDOR: there is no `{id}` route here. Assert the methods/sessions of user A are never returned to B's token (`GET /me/verification` with B shows B's `verified_via`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pytest tests/test_me_verification.py tests/test_money.py -q` (wallet) → PASS.
- [ ] **Step 5:** Commit `feat(me): manage verification methods; step-up with any enrolled method`.

---

### Task 8: Recovery without SMS (decision 2)

**Files:**
- Modify: `backend/app/services/recovery.py`, the `/auth/recovery/*` routes, `RecoveryVerifyIn` (drop `sms_code`), `backend/app/api/routers/auth.py` (new `/me/recovery/{recovery_id}/cancel`)
- Test: `backend/tests/test_recovery.py` (update)

**Interfaces:**
- `start()` returns `dict`. With email OTP **enabled**: today's emailed link, response `{"status":"sent"}`. With it **disabled**: the response is `{"status":"sent","recovery_token": raw}` for every input. Unknown/blocked/no-NID/too-many accounts get `new_opaque_token(32)` that is never stored. A real request stores `requester_token_hash = hash_token(raw)` and also `email_token_hash` = the same hash, so `verify` keeps one lookup.
- `verify(db, token, nid_number, password, request)`: factors = `{"nid", "password", "account_open"}` + `"email": True` when the token came by email. Still one try. `requester_token_hash` is NOT cleared (it is needed for complete when email is off).
- `approve()`: no SMS. With email off, the owner is told via an in-app notification `recovery_approved` (cancel button). `complete(token, password)` accepts `complete_token_hash` (email on) OR `requester_token_hash` (email off).
- `POST /me/recovery/{recovery_id}/cancel` (`CurrentUser`): only the owner's own APPROVED request, else `not_found("recovery_not_found")`.

- [ ] **Step 1: Failing tests:** update `test_full_recovery_replaces_the_authenticator` to the email-off path (token from the response, no SMS). Add `test_full_recovery_with_email_link(email_otp_on)`. `test_start_same_body_shape_for_every_account_email_off` (keys equal, token length equal). `test_decoy_token_fails_like_a_wrong_factor` → `recovery_failed`. `test_wrong_factor_kills_request` (parametrize `nid`, `password`). `test_owner_cancels_in_app` + `test_cannot_cancel_someone_elses_recovery` (IDOR → 404). `test_no_sms_sent_anywhere` (`all(m.kind == "email" for m in outbox)`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pytest tests/test_recovery.py -q` → PASS.
- [ ] **Step 5:** Commit `feat(recovery): NID + password + admin, email factor only when enabled; no SMS`.

---

### Task 9: Email reclaim and admin tools (decision 1, spec §10)

**Files:**
- Create: `backend/app/services/verification/claims.py`
- Modify: `backend/app/api/routers/auth.py` (claim routes), `backend/app/api/routers/admin.py`, schemas
- Test: `backend/tests/test_email_claim.py`, `backend/tests/test_admin_verification.py`

**Interfaces:**
- `POST /auth/email-claim/start` `{email}` (public, `CaptchaRequired`, `RateLimit(5,3600)`, `require_method("email_otp")`) → always 202 `{"resend_after"}`. A code goes out only if a user with that canonical email exists AND `email_verified_at IS NULL`, subject = that user, purpose `EMAIL_CLAIM`, sent to the typed address (it canonicalises to the same mailbox).
- `POST /auth/email-claim/verify` `{email, code}` → generic `invalid_code` on any failure. On success: an `EmailClaim(pending_admin)` (one open per `email_idx`), `notify_admins("email_claim_pending")`, audit `auth.email_claim_submitted`. Response `{"status":"pending_admin"}`.
- `GET /admin/email-claims` / `POST /admin/email-claims/{id}/approve` / `POST /admin/email-claims/{id}/reject {reason}` (`AdminUser`). Approve (only if the target's `email_verified_at` is still NULL, else `bad_request("email_already_verified")`): target `email_idx = blind_index(f"released:{claim.id}")`, `email_enc = encrypt_str(f"released-{claim.id}@invalid")`, `status=CLOSED`, `blocked_reason="email_claimed"`, `revoke_all`, in-app notification to the target. The claimant gets mail `email_claim_result` (sent to `decrypt_str(claim.email_enc)`). Audit `admin.email_claim_approve`.
- `GET /admin/users/{user_id}/verification` → `{verified_via, email_verified_at, methods: [{key, enrolled_at, last_used_at, disabled_at}]}` (no secrets).
- `POST /admin/users/{user_id}/verification/reset` `{reason, totp_code}` (admin TOTP step-up). The target must have an APPROVED KYC (`bad_request("nid_not_approved")`); not self (`forbidden("cannot_reset_self")`). Clears every method, TOTP fields, backup codes, pending secret. `status=PENDING_VERIFY`, `revoke_all`, mail `methods_reset`, audit `admin.verification_reset` with the reason.

- [ ] **Step 1: Failing tests:** `test_claim_releases_address_from_unverified_squatter(email_otp_on)` (squatter registers victim's Gmail via TOTP → claim → admin approves → squatter CLOSED; victim can now sign up via email OTP). `test_claim_against_verified_owner_sends_nothing_same_response`. `test_claim_spelling_variants_share_subject` (Review Focus 3). `test_claim_routes_404_when_disabled`. `test_non_admin_cannot_reach_claims_or_reset` (403). `test_admin_reset_requires_approved_nid_and_is_audited`. `test_admin_cannot_reset_self`. `test_admin_view_has_no_secrets`. `test_after_reset_user_reenrols_and_returns_to_active`. `test_unknown_ids_404` (claims, users).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pytest tests/test_email_claim.py tests/test_admin_verification.py tests/test_security_audit.py -q` → PASS. Then the full `pytest -q` → all green.
- [ ] **Step 5:** Commit `feat: email reclaim flow and admin verification tools`.

---

### Task 10: Frontend building blocks: OTP input, method cards, API hooks, i18n

**Files:**
- Create: `frontend/src/components/OtpInput.tsx`, `frontend/src/components/OtpInput.test.tsx`, `frontend/src/components/verification.tsx`, `frontend/src/components/verification.test.tsx`
- Modify: `frontend/src/i18n/{en,bn}.json` (`verify.*` namespace + new `errors.*`; use the `campushaat-i18n` skill)

**Interfaces:**
- `OtpInput({ value, onChange, autoFocus?, disabled?, label, error? })`: 6 `<input inputMode="numeric">`. The first carries `autoComplete="one-time-code"`. Paste of 6 digits (or "123 456") fills every box. Backspace moves left. One visible `<label>`, group `role="group"` + `aria-label`, each box `aria-label="digit n of 6"` (i18n). Tokens only.
- `useVerificationMethods()` → TanStack query on `GET /auth/methods`, `staleTime: 5 min`.
- `MethodCards({ methods, available, value, onChange })`: radio-card list. `available` = keys the server allows here. A known-but-disabled key renders a non-interactive card with a "coming soon" badge (`aria-disabled`). Icons: `Smartphone` (totp), `Mail` (email_otp). Copy states "phone number is never verified by SMS" (spec §9).
- `EmailCodeStep({ sendPath, sendBody, onCode })`: send button, cooldown countdown, `OtpInput`, resend; errors via `errorMessage(x, t)`.

- [ ] **Step 1: Failing Vitest tests:** `pastes six digits into six boxes`. `has one-time-code autocomplete`. `backspace moves focus left`. `MethodCards shows only enabled methods as selectable and email as coming soon when disabled`. `MethodCards hides a method the server does not list`.
- [ ] **Step 2:** `cd frontend && npx vitest run src/components` → FAIL (watch the drive-letter trap from memory).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Vitest → PASS. `npx tsc --noEmit` → clean.
- [ ] **Step 5:** Commit `feat(web): OTP input and method chooser components`.

---

### Task 11: Frontend auth pages: register, login, forgot, recovery, claim

**Files:**
- Modify: `frontend/src/pages/auth/AuthPages.tsx` (`RegisterPage`, `LoginPage`, `ForgotPasswordPage`; delete `VerifyContact`), `frontend/src/pages/auth/RecoveryPages.tsx` (drop the SMS field; show/keep the recovery token when the start response returns one; new `ClaimEmailPage`), `frontend/src/App.tsx` (route `claim-email`; remove `verify-email` if unused)
- Test: `frontend/src/pages/auth/AuthPages.test.tsx`

**Interfaces / flows:**
- Register: `form` → `choose` (`MethodCards`, step 2/3) → `proof` (`TotpSetup` re-pointed at `/auth/register/totp/confirm` with `registration_token`, or `EmailCodeStep` + `/auth/register/email-otp/verify`) → `backup` (TOTP only) → `/app/kyc`. With exactly one enabled method, preselect it but still show the step (method-agnostic UI).
- Login: password → if `methods.length > 1`, a picker (default `default_method`) → code (`OtpInput`; "use a backup code" link → text field) → `/auth/login/verify`. Handles `no_method_available` with a support message.
- Forgot: identifier + new password + method picker over ALL enabled methods + backup code. Email path calls `/auth/email-otp/send` purpose `password_reset`.

- [ ] **Step 1: Failing tests** (msw or mocked `api`, following the existing `InstitutionPicker.test.tsx` style): `register step 2 lists totp only when email disabled`. `login shows picker only for users with two methods`. `forgot page never asks the server which methods an account has` (no request before submit except `/auth/methods`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Vitest + `tsc` + `npm run build` → PASS.
- [ ] **Step 5:** Commit `feat(web): method-agnostic sign-up, login and password reset`.

---

### Task 12: Frontend security settings, verify-email prompt, admin, wallet

**Files:**
- Modify: `frontend/src/pages/user/SecurityPage.tsx` (route `settings/sessions` stays; heading becomes "Security"), the app shell (banner when `email_otp` is enabled and `!me.email_verified`, dismissible per session, non-blocking), `frontend/src/pages/admin/AdminPages.tsx` (user detail: verification panel + reset dialog; email-claims queue), `frontend/src/pages/user/WalletPage.tsx` (method select for step-up)
- Test: `frontend/src/pages/user/SecurityPage.test.tsx`

- [ ] **Step 1: Failing tests:** `remove button disabled with tooltip on the last method`. `remove asks for a code from a different method`. `add gmail card hidden when email disabled`. `verify-email banner only when enabled and unverified`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Vitest + `tsc` + build → PASS.
- [ ] **Step 5:** Commit `feat(web): security settings for verification methods; admin tools`.

---

### Task 13: End-to-end and screenshots

**Files:**
- Modify: `e2e/tests/a-signup-kyc.spec.ts`, `e2e/tests/b-one-account.spec.ts`, every spec/support file using `smsCode`/`emailLinkToken` (grep), `e2e/playwright.config.ts`
- Create: `e2e/tests/j-verification-methods.spec.ts`, plus a Playwright project `email-otp` that starts a second API (separate port) with `VERIFICATION_METHODS=totp,email_otp EMAIL_BACKEND=console`

- [ ] **Step 1:** Write the specs. Default project: TOTP sign-up → backup codes → KYC page. TOTP login. Chooser shows the Gmail card as "coming soon". `email-otp` project: sign-up via Gmail code (`emailOtp()` from the outbox), login via email, forgot password via email, add TOTP in settings, remove email.
- [ ] **Step 2:** `make e2e` → FAIL before the wiring, then PASS.
- [ ] **Step 3:** Visual: add the method chooser, OTP entry, login method picker and security settings to `make e2e-visual` at 390 px and 1280 px × bn/en × dark/light (32 images), `--update-snapshots` once, and look at every image (360 px overflow, contrast in dark).
- [ ] **Step 4:** Commit `test(e2e): verification methods, TOTP and email OTP paths`.

---

### Task 14: Docs

**Files:** `docs/03-WORKFLOWS.md` (mermaid: sign-up with method choice, login method picker, reset, recovery without SMS, email claim; state diagram with PENDING_VERIFY), `docs/06-SECURITY.md` (email OTP controls; residual risks: TOTP sign-up does not prove Gmail ownership, mitigated by reclaim; sign-up completion reveals "identifier_in_use" after only a TOTP proof (captcha + rate limit bound it); the phone is never verified), `docs/01-REQUIREMENTS.md` (req. #9 → "TOTP or Email OTP, no SMS"), `docs/05-DATA-MODEL.md`, `docs/09-ROADMAP-AND-OPEN-DECISIONS.md` (mark #7/#8 superseded 2026-11-30; follow-ups: drop dead registration columns, rename `totp_code` → `code`, Mailpit-backed e2e-stack), `docs/10-IDENTITY-THREAT-MODEL.md`, `.env.example`, new `docs/ENABLE-EMAIL-OTP.md`:

```
1. VERIFICATION_METHODS=totp,email_otp
2. SMTP_HOST=   3. SMTP_PORT=587   4. SMTP_USER=   5. SMTP_PASSWORD=   6. MAIL_FROM="CampusHaat <no-reply@your-domain>"
Restart the API. If anything is missing it refuses to start and names the variable. Done.
(SPF/DKIM for MAIL_FROM's domain; try it locally first with `docker compose --profile dev up -d mailpit`, SMTP_HOST=localhost SMTP_PORT=1025.)
```

- [ ] **Step 1:** Write the docs. Render the mermaid blocks (e.g. `npx @mermaid-js/mermaid-cli` is NOT a dependency: use the existing `docs/diagrams` workflow, if any; otherwise check them in a GitHub/VS Code preview).
- [ ] **Step 2:** `grep -rni "sms\|pending_2fa" docs/ .env.example` → only historical mentions in `BOOTSTRAP-REPORT.md`/`SECURITY-AUDIT.md` and in the superseded decisions.
- [ ] **Step 3:** Commit `docs: verification methods, no SMS, enabling email OTP`.

---

### Task 15: Final verification

- [ ] **Step 1:** Invoke the `campushaat-security-review` skill on the whole change. Fix every finding (each fix gets a test).
- [ ] **Step 2:** `make lint test build` → paste the full tail output (counts). `make e2e` and `make e2e-visual` → paste the results.
- [ ] **Step 3:** Flag check by hand: start the API with `VERIFICATION_METHODS=totp,email_otp` and empty SMTP, `ENV=production` → refuses, naming the variables. Fill them in (Mailpit) → starts and sends a code. No code change in between.
- [ ] **Step 4:** Use superpowers:verification-before-completion, then report against the spec's "Done when".
