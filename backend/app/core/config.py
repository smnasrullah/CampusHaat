from decimal import Decimal
import re
from functools import lru_cache
from typing import Literal

from cryptography.fernet import Fernet
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


MIN_SECRET = 32  # production: SECRET_KEY signs sessions, HMAC_KEY keys every blind index and token hash
KNOWN_METHODS = ("totp", "email_otp")  # account verification methods VERIFICATION_METHODS may name


def _is_fernet_key(key: str) -> bool:
    try:
        Fernet(key.encode())
    except ValueError:  # wrong length, or not base64
        return False
    return True


SSL_MODES = ("disable", "prefer", "require", "verify-ca", "verify-full")  # asyncpg's names
# what follows "://". The login ends at the first "@" after which a host, a database and `key=value` parameters can be read
_URL_PARTS = re.compile(r"^(?:(?P<login>.*?)@)?(?P<location>[^@/?]*(?:/[^@?]*)?)(?:\?(?P<query>\w+=.*))?$")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    app_name: str = "CampusHaat"
    env: Literal["development", "test", "production"] = "development"  # a typo must not skip the production checks
    api_prefix: str = "/api/v1"

    database_url: str = "postgresql+asyncpg://campushaat:campushaat@localhost:5432/campushaat"
    redis_url: str | None = None

    # --- secrets (generate with: python -m app.scripts.gen_secrets) ---
    secret_key: str = Field(default="dev-only-change-me-dev-only-change-me")  # JWT signing
    encryption_key: str = ""  # Fernet key (urlsafe base64, 32 bytes) for reversible PII encryption
    # Key rotation: comma-separated Fernet keys, NEWEST FIRST. When set it replaces ENCRYPTION_KEY.
    encryption_keys: str = ""
    hmac_key: str = "dev-only-hmac-key-change-me"  # blind-index key (email/phone/NID uniqueness lookups)
    # Chat encryption at rest (core/msgcrypto.py): Fernet keys, comma-separated, NEWEST FIRST. They wrap the
    # per-conversation data keys. Must differ from ENCRYPTION_KEY(S). Rotation: python -m app.scripts.rotate_message_keys
    message_master_keys: str = ""

    # --- client IP (core/net.py; docs/06-SECURITY.md "Client address"), checked in this order ---
    # 1. EDGE_SECRET: a web host that forwards /api (Vercel) proves it with this secret in EDGE_SECRET_HEADER; only
    #    then is its client-address header trusted. Same value as ORIGIN_SECRET in Vercel. Empty = off.
    edge_secret: str = ""
    edge_secret_header: str = "x-origin-secret"
    edge_client_ip_header: str = "x-vercel-forwarded-for"
    # 2. A header the platform's edge OVERWRITES on every request (Render is behind Cloudflare: cf-connecting-ip).
    #    Only set it when the API is reachable through that edge alone, or anyone can name their own address.
    client_ip_header: str = ""
    # 3. Peers allowed to set X-Forwarded-For (CIDRs). Empty = trust nobody: the peer's address is used.
    trusted_proxies: list[str] = Field(default_factory=list)

    # --- identity verification (Phase 3) ---
    frontend_base_url: str = "http://localhost:5173"  # links in emails point here
    registration_hours: int = 48  # unverified registrations disappear after this
    email_token_hours: int = 24
    otp_max_attempts: int = 5  # wrong codes per setup token (authenticator set-up / re-enrolment)
    email_per_address_per_day: int = 3
    recovery_cooloff_hours: int = 24
    recovery_window_hours: int = 72  # after the cool-off, how long the approved recovery stays usable
    recovery_max_failures: int = 3  # failed recovery requests per account per 7 days
    captcha_after_failures: int = 3  # login / password reset ask for a CAPTCHA after this many failures

    # --- account verification methods, comma-separated: totp (default) and/or email_otp (built, OFF until listed here) ---
    verification_methods: str = "totp"
    email_otp_ttl_seconds: int = 600
    email_otp_max_attempts: int = 5
    email_otp_resend_cooldown: int = 60
    email_otp_sends_per_hour: int = 5
    email_otp_per_address_per_day: int = 20  # silent, sign-up / password reset / email claim only: over it nothing changes and no mail goes out (protects the sender's reputation)

    # --- email: auto (smtp when SMTP_HOST is set, else console, or disabled in production) | console (dev) | memory (tests)
    #     | smtp | disabled (nothing is emailed) ---
    email_backend: Literal["auto", "console", "memory", "smtp", "disabled"] = "auto"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from: str = "CampusHaat <no-reply@example.invalid>"

    # --- CAPTCHA: disabled (dev/tests) | turnstile (Cloudflare) ---
    captcha_backend: Literal["disabled", "turnstile"] = "disabled"
    turnstile_secret: str = ""
    turnstile_site_key: str = ""  # public; the frontend reads it from GET /auth/config

    # --- auth ---
    access_token_minutes: int = 15
    refresh_token_days: int = 14
    mfa_token_minutes: int = 5

    # --- admin accounts (docs/06-SECURITY.md "Admin console") ---
    admin_session_hours: int = Field(default=12, ge=1)  # an admin signs in again after this, however active
    admin_idle_minutes: int = Field(default=15, ge=1)  # the web app signs an idle admin out; refresh refuses past this
    admin_ip_allowlist: list[str] = Field(default_factory=list)  # CIDRs an admin may work from; empty = any address
    admin_requests_per_minute: int = Field(default=240, ge=1)  # per admin, every /admin route
    admin_exports_per_hour: int = Field(default=20, ge=1)  # per admin, CSV exports
    admin_pii_reads_per_hour: int = Field(default=300, ge=1)  # per admin: NID images, reported messages, verification
    max_failed_logins: int = 5
    lockout_minutes: int = 15
    totp_issuer: str = "CampusHaat"
    cookie_secure: bool = False  # True in production (HTTPS)
    cookie_samesite: str = "strict"
    kyc_grace_days: int = 7  # account auto-closes if NID not submitted/approved in time

    # --- business rules ---
    # --- money (Phase 4 decisions, docs/09) ---
    courier_idle_off_hours: int = Field(default=4, ge=1, le=72)  # available, no action, no job -> switched off
    delivery_commission_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100)  # platform cut of the courier fee
    escrow_enabled: bool = True  # buyer may pay the item price to the platform (confirm legal position first)
    payout_minimum: Decimal = Field(default=Decimal("100"), ge=0)  # weekly payout only when balance >= this (BDT)
    # payouts to one payee within 24 h reaching this need the admin's authenticator code (BDT)
    admin_payout_stepup_amount: Decimal = Field(default=Decimal("5000"), ge=0)
    auto_complete_hours: int = 72  # DELIVERED + this, no dispute -> COMPLETED -> held money released
    admin_payment_numbers: dict[str, str] = Field(default_factory=dict)  # {"bkash": "...", "nagad": "..."}

    # --- payment gateways (Phase 5, docs/06 "Payment gateways") ---
    # manual = buyer sends money to admin_payment_numbers and types the TrxID, an admin verifies it (Phase 4 flow).
    # api    = buyer is redirected to the provider's checkout; the server confirms with the provider's API.
    payment_mode_bkash: Literal["manual", "api"] = "manual"
    payment_mode_nagad: Literal["manual", "api"] = "manual"  # "api" refused until NagadProvider exists (docs/09)
    # bKash Tokenized Checkout. Sandbox base from developer.bka.sh; the production base comes with the merchant account.
    bkash_base_url: str = "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout"
    bkash_username: str = ""
    bkash_password: str = ""
    bkash_app_key: str = ""
    bkash_app_secret: str = ""
    bkash_timeout_seconds: float = 30.0  # bKash: "call Query Payment if Execute does not respond within 30 seconds"
    # Instant Payment Notification (AWS SNS). Only messages from this topic are accepted; empty = webhook refuses all.
    bkash_ipn_topic_arn: str = ""
    webhook_max_age_minutes: int = 60  # older SNS messages are refused even with a valid signature
    gateway_payment_minutes: int = 30  # an unfinished checkout is given up after this (order back to awaiting payment)

    # --- jobs and contracts (Phase 7) ---
    job_invites_per_hour: int = 50  # per poster
    work_file_max_bytes: int = 10 * 1024 * 1024
    work_files_per_submission: int = 5
    work_submissions_per_hour: int = 20  # per freelancer

    # --- scheduler (python -m app.scripts.scheduler) ---
    unpaid_order_hours: int = Field(default=24, ge=1)  # courier chosen but fee not paid -> cancelled, stock returned
    gateway_poll_minutes: int = Field(default=2, ge=1)
    idempotency_keep_days: int = Field(default=30, ge=1)
    webhook_event_keep_days: int = Field(default=90, ge=1)
    backup_dir: str = "./backups"
    backup_hour_utc: int = Field(default=21, ge=0, le=23)  # 03:00 in Bangladesh
    backup_keep_days: int = Field(default=14, ge=1)
    backup_timeout_seconds: int = 1800
    # "s3": also copy each day's dump to the (private) S3 bucket under backups/, and keep BACKUP_KEEP_DAYS there. Needed
    # wherever the local disk does not last (Render, Fly, Railway: wiped on every deploy, restart or sleep).
    backup_offsite: Literal["", "s3"] = ""
    # Run the scheduler and the notifier inside the API process (core/background.py) instead of as their own
    # processes. For hosts with a single web service (Render's free plan). Safe with several workers: every job holds
    # a Redis lock while it runs and notification delivery claims each item.
    run_background_in_api: bool = False
    background_start_delay_seconds: float = Field(default=30.0, ge=0)  # let a cold start serve its first visitors first

    # --- chat (Phase 6) ---
    chat_messages_per_minute: int = 30  # per user, over all conversations (text and attachments together)
    chat_attachments_per_hour: int = 30  # per user
    ws_connections_per_user: int = 5  # per API worker
    ws_connects_per_ip_per_minute: int = 300  # a whole campus can share one address
    chat_max_length: int = 2000  # characters per message
    chat_max_links: int = 3  # links per message (none while a message request is pending)
    chat_duplicate_per_10min: int = 5  # the same long text / text with a link, from one account -> spam_suspected
    chat_requests_per_day: int = 20  # new message requests to strangers, per account
    chat_request_max_messages: int = 3  # what a requester may send before the other side accepts
    chat_request_cooldown_days: int = 30  # after a decline, before the same person may ask again
    chat_edit_minutes: int = 15  # own messages can be edited this long after sending
    chat_deleted_retention_days: int = Field(default=30, ge=1)  # deleted messages are purged after this (not while reported)
    people_search_per_minute: int = 30

    # --- footer (Phase 19-3): the feedback form link and "Report to admin" ---
    feedback_form_url: str = "https://forms.gle/LjoZQFhrdVNw5hfCA"  # shown as the words "Google Form"; empty hides the link
    support_reports_per_hour: int = Field(default=5, ge=1)  # "Report to admin" messages per account
    ws_ticket_seconds: int = 30  # a WebSocket ticket is single-use and lives this long
    ws_auth_seconds: float = 10.0  # the first frame must carry the ticket
    ws_idle_seconds: float = 75.0  # clients ping every 25 s; silent sockets are closed
    ws_revalidate_seconds: float = 30.0  # how often an open socket re-checks that session and account are still valid
    presence_ttl_seconds: int = 90

    # --- notifications (Phase 6): in-app always; email and browser push through scripts/deliver_notifications ---
    notification_poll_seconds: float = 3.0
    notification_emails_per_user_per_day: int = 20
    # unread chat messages become ONE digest, never one mail per message
    push_digest_delay_minutes: int = 2  # unread this long -> push
    push_digest_interval_minutes: int = 15  # at most one message push per user in this window
    email_digest_delay_minutes: int = 30
    email_digest_interval_minutes: int = 360

    # --- Web Push: disabled | memory (tests) | webpush (VAPID keys from: python -m app.scripts.gen_secrets) ---
    push_backend: Literal["disabled", "memory", "webpush"] = "disabled"
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = ""  # mailto:you@your-domain or https://your-domain
    # The server POSTs to the URL a browser hands us, so only the browser vendors' push services are accepted (SSRF).
    # Entries starting with "." match any sub-domain.
    push_allowed_hosts: list[str] = Field(
        default_factory=lambda: ["fcm.googleapis.com", "updates.push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"]
    )

    # --- search (Phase 6) ---
    search_similarity_threshold: float = Field(default=0.45, ge=0.2, le=1.0)  # pg_trgm word_similarity for typos

    cors_origins: list[str] = ["http://localhost:5173"]
    rate_limit_enabled: bool = True

    # --- database connections (core/db.py; docs/RUNBOOK.md "Database"). Per process: API workers, notifier and
    # scheduler each hold their own pool, so workers × (pool + overflow) must stay under the server's limit. ---
    db_pool_size: int = Field(default=5, ge=1)
    db_max_overflow: int = Field(default=10, ge=0)
    db_connect_timeout: float = Field(default=10.0, gt=0)  # seconds to open one connection (asyncpg's own default: 60)
    db_pool_timeout: float = Field(default=10.0, gt=0)  # seconds to wait for a free connection before a 500
    # managed Postgres and poolers drop idle connections (often after 5 min): recycle before they do
    db_pool_recycle: int = Field(default=280, ge=-1)
    # none: the database itself; session: a pooler in session mode (Supabase pooler :5432); transaction: PgBouncer /
    # Supabase pooler :6543, where prepared statements and per-connection SETs do not survive between transactions
    db_pooler: Literal["none", "session", "transaction"] = "none"
    db_ssl: Literal["", "disable", "prefer", "require", "verify-ca", "verify-full"] = ""  # "" = asyncpg's default
    db_statement_timeout_ms: int = Field(default=30_000, ge=0)  # 0 = server default (no limit)
    db_idle_in_tx_timeout_ms: int = Field(default=60_000, ge=0)
    db_max_connections: int = Field(default=0, ge=0)  # the server's limit, for the startup check; 0 = unknown
    telemetry_per_ip_per_minute: int = 12  # POST /telemetry/realtime

    storage_dir: str = "./storage"  # local storage: NID images under kyc/, listing photos under public/, chat photos under private/

    # --- listing, chat and NID photos: "local" (dev) or "s3" (AWS S3 / MinIO, one PRIVATE bucket; NID images under kyc/) ---
    storage_backend: Literal["local", "s3"] = "local"
    s3_bucket: str = ""
    s3_endpoint_url: str = ""  # empty = AWS; MinIO: http://localhost:9000
    s3_region: str = "us-east-1"
    s3_access_key: str = ""  # empty = boto3 default credential chain (e.g. instance role)
    s3_secret_key: str = ""

    # --- bootstrap admin (used by scripts/create_admin.py) ---
    admin_email: str = ""
    admin_phone: str = ""
    admin_password: str = ""
    admin_name: str = "Platform Admin"

    @model_validator(mode="after")
    def _asyncpg_database_url(self):
        """Hosts hand out libpq URLs (`postgres://...?sslmode=require`) and dashboards keep pasted quotes; asyncpg takes
        none of that. Never raises: a validation error here would print the whole URL, password included."""
        url = self.database_url.strip().strip("\"'").strip()
        scheme, sep, rest = url.partition("://")
        if sep and scheme in ("postgres", "postgresql", "postgresql+asyncpg"):
            if parts := _URL_PARTS.match(rest):
                login, location, query = parts.group("login", "location", "query")
                kept = []
                for part in filter(None, (query or "").split("&")):
                    key, _, value = part.partition("=")
                    mode = "prefer" if value == "allow" else value
                    if key == "sslmode" and mode in SSL_MODES:
                        self.db_ssl = self.db_ssl or mode  # DB_SSL, when set, wins
                    else:
                        kept.append(part)
                # a raw "@" would cut the password short: the tail would pass for the host, and be printed as one
                login = "" if login is None else login.replace("@", "%40") + "@"
                url = f"postgresql+asyncpg://{login}{location}" + ("?" + "&".join(kept) if kept else "")
        self.database_url = url
        return self

    @field_validator("admin_ip_allowlist")
    @classmethod
    def _allowlist_is_cidrs(cls, v: list[str]) -> list[str]:
        import ipaddress

        for c in v:
            ipaddress.ip_network(c.strip(), strict=False)  # ValueError -> refused at startup
        return [c.strip() for c in v]

    @field_validator("feedback_form_url")
    @classmethod
    def _feedback_url_is_https(cls, v: str) -> str:
        v = v.strip()
        if v and not (v.startswith("https://") and len(v) > len("https://") and " " not in v):
            raise ValueError("FEEDBACK_FORM_URL must be an https:// address (or empty to hide the link)")
        return v

    def secret_problems(self) -> list[str]:
        """Secrets that are set but unusable (checked at startup in every environment). A secret that is not set at all
        keeps its development default, which production_problems refuses. Values are never part of the message."""
        p = []
        for name in ("secret_key", "hmac_key"):
            value = getattr(self, name)
            if value != type(self).model_fields[name].default and len(value) < MIN_SECRET:
                p.append(f"{name.upper()} is " + ("empty" if not value else f"shorter than {MIN_SECRET} characters"))
        name = "encryption_keys" if self.encryption_keys.strip() else "encryption_key"
        if not all(_is_fernet_key(k.strip()) for k in getattr(self, name).split(",") if k.strip()):
            p.append(f"{name.upper()} is not a Fernet key (url-safe base64 of 32 bytes)")
        if not all(_is_fernet_key(k) for k in self.message_keys):
            p.append("MESSAGE_MASTER_KEYS has an entry that is not a Fernet key (url-safe base64 of 32 bytes)")
        return p

    @property
    def message_keys(self) -> list[str]:
        return [k.strip() for k in self.message_master_keys.split(",") if k.strip()]

    def message_key_problems(self) -> list[str]:
        keys = self.message_keys
        if not keys:
            return ["MESSAGE_MASTER_KEYS (chat encryption: make secrets)"]
        if not all(_is_fernet_key(k) for k in keys):
            return ["MESSAGE_MASTER_KEYS (an entry is not a Fernet key)"]
        pii = {k.strip() for k in f"{self.encryption_keys},{self.encryption_key}".split(",") if k.strip()}
        if pii & set(keys):
            return ["MESSAGE_MASTER_KEYS must not reuse ENCRYPTION_KEY(S)"]
        return []

    def backup_problems(self) -> list[str]:
        if self.backup_offsite == "s3" and not (self.storage_backend == "s3" and self.s3_bucket):
            return ["BACKUP_OFFSITE=s3 needs STORAGE_BACKEND=s3 and S3_BUCKET (the dump goes to the private bucket under backups/)"]
        return []

    def storage_problems(self) -> list[str]:
        """Checked at startup in every environment: without a bucket every photo request would be a 500."""
        if self.storage_backend == "s3" and not self.s3_bucket.strip():
            return ["STORAGE_BACKEND=s3 needs S3_BUCKET (the bucket's name; also S3_ENDPOINT_URL, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY unless AWS defaults apply)"]
        return []

    def origin_problems(self) -> list[str]:
        """Settings that disagree about where the site is. Warnings, not a refusal to start: the site still works,
        but links in emails would lead elsewhere."""
        site = self.frontend_base_url.rstrip("/")
        parts = site.split("/")
        origin = "/".join(parts[:3]) if len(parts) >= 3 else site
        allowed = {o.rstrip("/") for o in self.cors_origins}
        if origin not in allowed:
            return [f"FRONTEND_BASE_URL ({origin}) is not one of CORS_ORIGINS: links in emails lead to a site this API does not serve"]
        return []

    def production_problems(self) -> list[str]:
        """Settings that must be fixed before the API may start with ENV=production."""
        p = []
        for name in ("secret_key", "hmac_key"):
            value = getattr(self, name)
            if value.startswith("dev-only") or len(value) < MIN_SECRET:
                p.append(f"{name.upper()} (a random value of at least {MIN_SECRET} characters: make secrets)")
        if self.edge_secret and len(self.edge_secret) < MIN_SECRET:  # optional, but a guessable one lets anyone pick their IP
            p.append(f"EDGE_SECRET (empty, or a random value of at least {MIN_SECRET} characters: make secrets)")
        if not self.cookie_secure:
            p.append("COOKIE_SECURE=true")
        if self.cookie_samesite.lower() not in ("strict", "lax"):
            p.append("COOKIE_SAMESITE=strict")
        if "*" in self.cors_origins:
            p.append("CORS_ORIGINS (list the web origins; * is not allowed with cookies)")
        if self.captcha_backend == "turnstile" and not self.turnstile_secret:
            p.append("TURNSTILE_SECRET")
        if not (self.encryption_key or self.encryption_keys):
            p.append("ENCRYPTION_KEY")
        p.extend(self.message_key_problems())
        if not self.redis_url:
            p.append("REDIS_URL (rate limits and OTPs must be shared by all workers)")
        if self.captcha_backend != "turnstile":
            p.append("CAPTCHA_BACKEND=turnstile")
        if self.push_backend == "memory":
            p.append("PUSH_BACKEND=webpush or disabled")
        if self.email_backend in ("console", "memory"):  # full mails (addresses, links) on disk / unbounded in memory
            p.append("EMAIL_BACKEND (smtp, auto or disabled in production)")
        p.extend(self.push_problems())
        p.extend(self.payment_problems())
        if self.payment_mode_bkash == "api" and "sandbox" in self.bkash_base_url:
            p.append("BKASH_BASE_URL (still the sandbox)")
        return p

    @property
    def enabled_methods(self) -> tuple[str, ...]:
        """VERIFICATION_METHODS as a lower-cased, de-duplicated tuple in the order written (blank entries dropped)."""
        names = (n.strip().lower() for n in self.verification_methods.split(","))
        return tuple(dict.fromkeys(n for n in names if n))

    @property
    def email_otp_enabled(self) -> bool:
        return "email_otp" in self.enabled_methods

    @property
    def resolved_email_backend(self) -> str:
        if self.email_backend != "auto":
            return self.email_backend
        if self.smtp_host:
            return "smtp"
        return "disabled" if self.env == "production" else "console"

    def verification_problems(self) -> list[str]:
        """VERIFICATION_METHODS errors (checked at startup in every environment)."""
        methods = self.enabled_methods
        if not methods:
            return [f"VERIFICATION_METHODS must name at least one of: {', '.join(KNOWN_METHODS)}"]
        p = []
        unknown = [m for m in methods if m not in KNOWN_METHODS]
        if unknown:
            p.append(f"VERIFICATION_METHODS has unknown {', '.join(unknown)} (known: {', '.join(KNOWN_METHODS)})")
        backend = self.resolved_email_backend
        if self.email_otp_enabled and backend == "disabled":
            p.append("email_otp needs email to be sent, but EMAIL_BACKEND resolves to disabled (set EMAIL_BACKEND=smtp or auto with SMTP_HOST, or remove email_otp from VERIFICATION_METHODS)")
        elif self.email_otp_enabled and self.env == "production" and backend != "smtp":
            p.append(f"email_otp in production needs EMAIL_BACKEND=smtp (or auto with SMTP_HOST), not {backend}: codes would not reach users")
        if self.email_otp_enabled and (backend == "smtp" or self.env == "production"):
            # with the console/memory backend (development, e2e) nothing real is sent, so SMTP is not required
            real_sender = "example.invalid" not in self.mail_from
            # a local Mailpit trial (loopback / compose name, port 1025, not production) needs no SMTP login
            mailpit = self.env != "production" and self.smtp_port == 1025 and self.smtp_host in ("localhost", "127.0.0.1", "mailpit")
            needed = ("smtp_host",) if mailpit else ("smtp_host", "smtp_user", "smtp_password")
            missing = [n.upper() for n in needed if not getattr(self, n)]
            if not real_sender or not self.mail_from:
                missing.append("MAIL_FROM")
            if missing:
                p.append("email_otp needs " + ", ".join(missing) + " (or remove email_otp from VERIFICATION_METHODS)")
        return p

    def push_problems(self) -> list[str]:
        if self.push_backend != "webpush":
            return []
        missing = [n for n in ("vapid_public_key", "vapid_private_key", "vapid_subject") if not getattr(self, n)]
        if missing:
            return ["PUSH_BACKEND=webpush needs " + ", ".join(m.upper() for m in missing)]
        if not self.vapid_subject.startswith(("mailto:", "https://")):
            return ["VAPID_SUBJECT must start with mailto: or https://"]
        return []

    def payment_problems(self) -> list[str]:
        """Gateway settings that make PAYMENT_MODE_*=api unusable (checked at startup in every environment)."""
        p = []
        if self.payment_mode_nagad == "api":
            p.append("PAYMENT_MODE_NAGAD=api (Nagad API not integrated yet, use manual)")
        if self.payment_mode_bkash == "api":
            missing = [n for n in ("bkash_username", "bkash_password", "bkash_app_key", "bkash_app_secret") if not getattr(self, n)]
            if missing:
                p.append("PAYMENT_MODE_BKASH=api needs " + ", ".join(m.upper() for m in missing))
            if not self.bkash_base_url.startswith("https://"):
                p.append("BKASH_BASE_URL must be https")
        return p


@lru_cache
def get_settings() -> Settings:
    return Settings()
