"""Migration 0011: user_verification_methods, email_otps, email_claims, PENDING_2FA -> PENDING_VERIFY.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
import sqlite3
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings
from app.core.security import blind_index, encrypt_str
from app.core.db import SessionLocal
from app.models.enums import AccountStatus, EmailClaimStatus, Profession
from app.models.geo import Institution
from app.models.identity import PendingRegistration
from app.models.user import User
from app.models.verification import EmailClaim, EmailOtp, UserVerificationMethod

BACKEND = Path(__file__).resolve().parents[1]
T0 = datetime(2026, 11, 1, 9, 30, tzinfo=UTC)


def _alembic(url: str, action, revision: str) -> None:
    # alembic/env.py reads get_settings().database_url. Patch the cached instance (other modules hold a reference
    # to it, so the cache must not be cleared) and put the shared test URL back afterwards.
    settings = get_settings()
    saved = settings.database_url
    settings.database_url = url
    try:
        cfg = Config(str(BACKEND / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND / "alembic"))
        action(cfg, revision)
    finally:
        settings.database_url = saved


def upgrade(url: str, revision: str) -> None:
    _alembic(url, command.upgrade, revision)


def downgrade(url: str, revision: str) -> None:
    _alembic(url, command.downgrade, revision)


def _path(url: str) -> str:
    return url.split("///", 1)[1]


def insert_raw_user(url: str, *, status: str, totp_confirmed_at: datetime | None) -> str:
    uid = uuid.uuid4()
    marker = uid.hex  # throwaway file DB; unique so the blind indexes do not collide
    now = datetime.now(UTC).isoformat()
    con = sqlite3.connect(_path(url))
    try:
        con.execute(
            "INSERT INTO users (id, email_enc, email_idx, phone_enc, phone_idx, password_hash, full_name, status,"
            " must_change_password, failed_logins, rating_as_seller, rating_as_buyer, rating_count, created_at, updated_at,"
            " totp_confirmed_at) VALUES (?,?,?,?,?,?,?,?,0,0,0,0,0,?,?,?)",
            (
                uid.hex, encrypt_str(marker), blind_index(f"e{marker}"), encrypt_str(marker), blind_index(f"p{marker}"),
                "x", "Migration Fixture", status, now, now,
                totp_confirmed_at.isoformat() if totp_confirmed_at else None,
            ),
        )
        con.commit()
    finally:
        con.close()
    return uid.hex


def select_all(url: str, table: str) -> list[sqlite3.Row]:
    con = sqlite3.connect(_path(url))
    con.row_factory = sqlite3.Row
    try:
        return con.execute(f"SELECT * FROM {table}").fetchall()  # noqa: S608 - table name is a test constant
    finally:
        con.close()


def select_col(url: str, table: str, column: str) -> list:
    con = sqlite3.connect(_path(url))
    try:
        return [r[0] for r in con.execute(f"SELECT {column} FROM {table} ORDER BY rowid")]  # noqa: S608
    finally:
        con.close()


def _tables(url: str) -> set[str]:
    con = sqlite3.connect(_path(url))
    try:
        return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    finally:
        con.close()


def _columns(url: str, table: str) -> set[str]:
    con = sqlite3.connect(_path(url))
    try:
        return {r[1] for r in con.execute(f"PRAGMA table_info({table})")}  # noqa: S608
    finally:
        con.close()


def _url(tmp_path) -> str:
    return f"sqlite+aiosqlite:///{tmp_path / 'm.db'}"


def test_upgrade_backfills_totp_rows_and_renames_status(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0010")
    insert_raw_user(url, status="active", totp_confirmed_at=T0)
    insert_raw_user(url, status="pending_2fa", totp_confirmed_at=None)
    upgrade(url, "0011")
    rows = select_all(url, "user_verification_methods")
    assert [(r["method"], datetime.fromisoformat(r["enrolled_at"]).replace(tzinfo=UTC)) for r in rows] == [("totp", T0)]
    assert sorted(select_col(url, "users", "status")) == ["active", "pending_verify"]
    assert select_col(url, "users", "verified_via") == ["totp", None]  # ordered as inserted
    assert {"email_otps", "email_claims", "user_verification_methods"} <= _tables(url)
    assert {"totp_secret_enc", "verify_method"} <= _columns(url, "pending_registrations")
    assert "requester_token_hash" in _columns(url, "recovery_requests")


def test_downgrade_restores_pending_2fa(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0010")
    insert_raw_user(url, status="pending_2fa", totp_confirmed_at=None)
    upgrade(url, "0011")
    assert select_col(url, "users", "status") == ["pending_verify"]
    downgrade(url, "0010")
    assert select_col(url, "users", "status") == ["pending_2fa"]
    tables = _tables(url)
    assert not ({"email_otps", "email_claims", "user_verification_methods"} & tables)
    assert "verified_via" not in _columns(url, "users")
    assert not ({"totp_secret_enc", "verify_method"} & _columns(url, "pending_registrations"))
    assert "requester_token_hash" not in _columns(url, "recovery_requests")


async def _user(db) -> User:
    marker = uuid.uuid4().hex
    u = User(
        email_enc=encrypt_str(marker), email_idx=blind_index(f"e{marker}"),
        phone_enc=encrypt_str(marker), phone_idx=blind_index(f"p{marker}"),
        password_hash="x", full_name="Constraint Fixture", status=AccountStatus.PENDING_VERIFY,
    )
    db.add(u)
    await db.flush()
    return u


async def test_method_unique_per_user_and_otp_subject_check():
    async with SessionLocal() as db:
        u = await _user(db)
        db.add(UserVerificationMethod(user_id=u.id, method="totp", enrolled_at=T0))
        await db.commit()
        db.add(UserVerificationMethod(user_id=u.id, method="totp", enrolled_at=T0))
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()

        u2 = await _user(db)
        expires = datetime(2026, 12, 1, tzinfo=UTC)
        # neither owner
        db.add(EmailOtp(subject_idx="s", purpose="login", code_hash="h", expires_at=expires))
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()
        # both owners
        u3 = await _user(db)
        inst = (await db.execute(select(Institution.id).limit(1))).scalar_one()
        marker = uuid.uuid4().hex
        pending = PendingRegistration(
            email_enc=encrypt_str(marker), email_idx=blind_index(f"e{marker}"), phone_enc=encrypt_str(marker),
            phone_idx=blind_index(f"p{marker}"), password_hash="x", full_name="Constraint Fixture", profession=Profession.STUDENT,
            institution_id=inst, email_token_expires_at=expires, expires_at=expires,
        )
        db.add(pending)
        await db.flush()
        db.add(EmailOtp(user_id=u3.id, pending_registration_id=pending.id, subject_idx="s", purpose="login",
                        code_hash="h", expires_at=expires))
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()
        # exactly one owner is fine
        u4 = await _user(db)
        db.add(EmailOtp(user_id=u4.id, subject_idx="s", purpose="login", code_hash="h", expires_at=expires))
        await db.commit()
        assert u2.id != u4.id


async def test_email_claim_defaults_to_pending_admin():
    async with SessionLocal() as db:
        u = await _user(db)
        c = EmailClaim(email_idx="i", email_enc=encrypt_str("claimant"), target_user_id=u.id)
        db.add(c)
        await db.commit()
        assert c.status == EmailClaimStatus.PENDING_ADMIN
