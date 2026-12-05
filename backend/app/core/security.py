"""Security primitives.

Rules of thumb used across the project:
- Passwords, backup codes, refresh tokens  -> ONE-WAY hash (argon2id / HMAC-SHA256). Never reversible.
- TOTP secret, NID number, phone, email, DOB -> reversible AES (Fernet) + a *blind index* (HMAC) for
  uniqueness / lookup. A DB leak alone does not reveal PII.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import unicodedata
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import get_settings

_ph = PasswordHasher()  # argon2id defaults (OWASP-compliant)


# ------------------------------------------------------------------ passwords
PASSWORD_RE_UPPER = re.compile(r"[A-Z]")
PASSWORD_RE_LOWER = re.compile(r"[a-z]")
PASSWORD_RE_DIGIT = re.compile(r"\d")


def validate_password_strength(pw: str) -> list[str]:
    problems = []
    if len(pw) < 10:
        problems.append("at least 10 characters")
    if not PASSWORD_RE_UPPER.search(pw):
        problems.append("an uppercase letter")
    if not PASSWORD_RE_LOWER.search(pw):
        problems.append("a lowercase letter")
    if not PASSWORD_RE_DIGIT.search(pw):
        problems.append("a digit")
    if len(pw) > 128:
        problems.append("at most 128 characters")
    return problems


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return _ph.verify(hashed, pw)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(hashed: str) -> bool:
    return _ph.check_needs_rehash(hashed)


# ------------------------------------------------------------ hashing / index
def _hmac_key() -> bytes:
    return get_settings().hmac_key.encode()


def blind_index(value: str) -> str:
    """Deterministic keyed hash for equality lookups/uniqueness (email, phone, NID)."""
    return hmac.new(_hmac_key(), value.encode(), hashlib.sha256).hexdigest()


def hash_token(token: str) -> str:
    """Hash for high-entropy random tokens (refresh tokens, backup codes)."""
    return hmac.new(_hmac_key(), token.encode(), hashlib.sha256).hexdigest()


def new_opaque_token(nbytes: int = 48) -> str:
    return secrets.token_urlsafe(nbytes)


def new_otp() -> str:
    """6-digit one-time code from the OS CSPRNG."""
    return f"{secrets.randbelow(10**6):06d}"


def otp_hash(purpose: str, challenge_id: str, code: str) -> str:
    """Bound to purpose + challenge: a code for registration A is useless for B or for recovery."""
    return hmac.new(_hmac_key(), f"otp:{purpose}:{challenge_id}:{code}".encode(), hashlib.sha256).hexdigest()


def same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def mask_phone(phone: str) -> str:
    """+8801712345678 -> +88017******78 (safe for logs and UI)."""
    return phone[:6] + "*" * max(0, len(phone) - 8) + phone[-2:] if len(phone) > 8 else "***"


def mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    return (local[:1] + "***@" + domain) if domain else "***"


# ---------------------------------------------------------------- encryption
_DEV_KEY = base64.urlsafe_b64encode(hashlib.sha256(b"campushaat-dev-key").digest()).decode()


def encryption_keys() -> list[str]:
    """Newest first. ENCRYPTION_KEYS (comma list) wins over the single ENCRYPTION_KEY."""
    s = get_settings()
    keys = [k.strip() for k in s.encryption_keys.split(",") if k.strip()] or ([s.encryption_key] if s.encryption_key else [])
    if not keys:
        if s.env == "production":
            raise RuntimeError("ENCRYPTION_KEY must be set in production")
        keys = [_DEV_KEY]  # deterministic dev key so local data survives restarts
    return keys


def _fernet() -> MultiFernet:
    """Encrypts with the first key; decrypts with any of them (key rotation, see scripts/rotate_encryption_key.py)."""
    return MultiFernet([Fernet(k.encode()) for k in encryption_keys()])


def encrypt_str(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt_str(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken as e:  # pragma: no cover
        raise ValueError("cannot decrypt value (wrong ENCRYPTION_KEY?)") from e


# ----------------------------------------------------------------------- JWT
def _now() -> datetime:
    return datetime.now(UTC)


def create_jwt(subject: str, purpose: str, minutes: int, extra: dict[str, Any] | None = None) -> str:
    payload = {
        "sub": subject,
        "purpose": purpose,
        "iat": _now(),
        "exp": _now() + timedelta(minutes=minutes),
        "jti": uuid.uuid4().hex,
        **(extra or {}),
    }
    return jwt.encode(payload, get_settings().secret_key, algorithm="HS256")


def decode_jwt(token: str, purpose: str) -> dict[str, Any]:
    """Raises jwt.PyJWTError on any problem (expired, bad signature, wrong purpose)."""
    data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"], options={"require": ["exp", "sub"]})
    if data.get("purpose") != purpose:
        raise jwt.InvalidTokenError("wrong token purpose")
    return data


# ---------------------------------------------------------------------- TOTP
def new_totp_secret() -> str:
    return pyotp.random_base32()


def totp_uri(secret: str, account_label: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=account_label, issuer_name=get_settings().totp_issuer)


def _totp_time() -> float:  # separate hook so tests can move the TOTP clock without breaking JWT timestamps
    return _now().timestamp()


def verify_totp(secret: str, code: str, last_used_step: int | None = None) -> int | None:
    """Return the matched time-step (for replay protection) or None if invalid."""
    code = (code or "").strip().replace(" ", "")
    if not (code.isascii() and code.isdigit()) or len(code) != 6:
        return None
    totp = pyotp.TOTP(secret)
    now = _totp_time()
    for offset in (-1, 0, 1):  # allow 30s clock drift each way
        step = int(now // totp.interval) + offset
        if last_used_step is not None and step <= last_used_step:
            continue
        if hmac.compare_digest(totp.at(step * totp.interval), code):
            return step
    return None


def new_backup_codes(n: int = 8) -> list[str]:
    return [f"{secrets.token_hex(2)}-{secrets.token_hex(2)}-{secrets.token_hex(2)}" for _ in range(n)]


# ------------------------------------------------------------ normalization
_GMAIL_DOMAINS = {"gmail.com", "googlemail.com"}


def normalize_email(email: str) -> str:
    """Canonical form so a+1@gmail.com, a.b@gmail.com and ab@googlemail.com all map to one identity."""
    email = email.strip().lower()
    local, _, domain = email.partition("@")
    if domain in _GMAIL_DOMAINS:
        local = local.split("+", 1)[0].replace(".", "")
        domain = "gmail.com"
    return f"{local}@{domain}"


def _ascii_digits(value: str) -> str:
    """A Bangla keyboard writes Bangla digits: the same number must give the same canonical form (and blind index)."""
    return "".join(str(unicodedata.decimal(c)) if c.isdecimal() else c for c in value)


_BD_MOBILE = re.compile(r"^(?:\+?880|0)?(1[3-9]\d{8})$")


def normalize_bd_phone(phone: str) -> str | None:
    """Return +8801XXXXXXXXX or None if it is not a valid Bangladeshi mobile number."""
    cleaned = _ascii_digits(re.sub(r"[\s\-()]", "", phone or ""))
    m = _BD_MOBILE.match(cleaned)
    return f"+880{m.group(1)}" if m else None


def normalize_nid(nid: str) -> str | None:
    digits = _ascii_digits(re.sub(r"\D", "", nid or ""))
    return digits if len(digits) in (10, 13, 17) else None  # smart NID 10, old 13/17
