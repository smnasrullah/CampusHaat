"""Create the first admin account.

    ADMIN_EMAIL=you@gmail.com ADMIN_PHONE=01XXXXXXXXX python -m app.scripts.create_admin

- If ADMIN_PASSWORD is empty a strong random password is generated and printed ONCE.
- The admin must change the password and scan the Google Authenticator QR at first login.
- Safe to re-run: refuses if the email/phone already exists.
"""
import asyncio
import secrets
import sys

from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.security import (
    blind_index,
    encrypt_str,
    hash_password,
    new_totp_secret,
    normalize_bd_phone,
    normalize_email,
    validate_password_strength,
)
from app.models import AuditLog, User
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType


async def create_admin(email: str, phone: str, password: str | None = None, name: str = "Platform Admin") -> tuple[User, str]:
    n_phone = normalize_bd_phone(phone)
    if "@" not in email or n_phone is None:
        raise SystemExit("ADMIN_EMAIL and a valid Bangladeshi ADMIN_PHONE (01XXXXXXXXX) are required")
    generated = password is None or password == ""
    password = password or ("Aa1-" + secrets.token_urlsafe(14))
    problems = validate_password_strength(password)
    if problems:
        raise SystemExit("ADMIN_PASSWORD too weak: needs " + ", ".join(problems))
    async with SessionLocal() as db:
        e_idx, p_idx = blind_index(normalize_email(email)), blind_index(n_phone)
        same = (User.email_idx == e_idx) | (User.phone_idx == p_idx)
        if (await db.execute(select(User.id).where(User.account_type == AccountType.ADMIN, same))).first():
            raise SystemExit("An admin account with this email or phone already exists")
        user = User(
            account_type=AccountType.ADMIN,
            email_enc=encrypt_str(email.strip().lower()),
            email_idx=e_idx,
            phone_enc=encrypt_str(n_phone),
            phone_idx=p_idx,
            password_hash=hash_password(password),
            full_name=name,
            status=AccountStatus.ACTIVE,
            must_change_password=True,
            totp_secret_enc=encrypt_str(new_totp_secret()),
            # the operator running this script vouches for ADMIN_EMAIL / ADMIN_PHONE (audited below)
            email_verified_at=utcnow(),
            phone_verified_at=utcnow(),
        )
        db.add(user)
        await db.flush()
        db.add(AuditLog(actor_id=None, action="auth.identifiers_vouched", target_type="user", target_id=str(user.id), meta={"by": "bootstrap_script"}))
        await db.commit()
        return user, password if generated else "(taken from ADMIN_PASSWORD)"


def main() -> None:
    s = get_settings()
    user, pw = asyncio.run(create_admin(s.admin_email, s.admin_phone, s.admin_password, s.admin_name))
    print("Admin created.")
    print(f"  login : {s.admin_email}")
    print(f"  password (shown once): {pw}")
    print("  Next  : log in -> set a new password -> scan the QR with Google Authenticator.")


if __name__ == "__main__":
    sys.exit(main())
