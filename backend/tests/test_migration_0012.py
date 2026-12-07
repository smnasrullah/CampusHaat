"""Migration 0012: user_roles -> users.account_type, NID only for delivery/shop, per-type uniqueness, the report.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
import logging
import sqlite3
import uuid
from datetime import UTC, datetime

import pytest

from tests.test_migration_0011 import _columns, _path, _tables, _url, downgrade, insert_raw_user, select_all, upgrade

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC).isoformat()


def _exec(url: str, sql: str, args: tuple = ()) -> None:
    con = sqlite3.connect(_path(url))
    try:
        con.execute(sql, args)
        con.commit()
    finally:
        con.close()


def role(url: str, uid: str, name: str, status: str = "approved") -> None:
    _exec(url, "INSERT INTO user_roles (id, user_id, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?)", (uuid.uuid4().hex, uid, name, status, NOW, NOW))


def courier_profile(url: str, uid: str) -> None:
    _exec(
        url,
        "INSERT INTO delivery_profiles (user_id, vehicle, base_area_id, address, service_area_ids, available, rules_version_ack, completed_count,"
        " rating, rating_count, created_at, updated_at) VALUES (?,?,?,?,?,0,0,0,0,0,?,?)",
        (uid, "motorbike", uuid.uuid4().hex, "House 1", "[]", NOW, NOW),
    )


def shop_row(url: str, uid: str) -> None:
    _exec(
        url,
        "INSERT INTO shops (id, owner_id, name, slug, address, opening_hours, rating, rating_count, created_at, updated_at) VALUES (?,?,?,?,?,?,0,0,?,?)",
        (uuid.uuid4().hex, uid, "Shop", f"shop-{uid[:6]}", "Market", "{}", NOW, NOW),
    )


def by_id(url: str, table: str, key: str = "id") -> dict:
    return {r[key]: r for r in select_all(url, table)}


@pytest.fixture
def migrated(tmp_path, caplog):
    url = _url(tmp_path)
    upgrade(url, "0011")
    ids = {
        "student": insert_raw_user(url, status="pending_kyc", totp_confirmed_at=None),
        "active_student": insert_raw_user(url, status="active", totp_confirmed_at=None),
        "closed_student": insert_raw_user(url, status="closed", totp_confirmed_at=None),
        "courier": insert_raw_user(url, status="active", totp_confirmed_at=None),
        "applicant": insert_raw_user(url, status="active", totp_confirmed_at=None),
        "shopkeeper": insert_raw_user(url, status="pending_kyc", totp_confirmed_at=None),
        "admin": insert_raw_user(url, status="active", totp_confirmed_at=None),
    }
    for name in ids:
        if name != "admin":
            role(url, ids[name], "user")
    role(url, ids["courier"], "delivery")
    courier_profile(url, ids["courier"])
    role(url, ids["applicant"], "delivery", "pending")  # applied from a user account, never approved
    courier_profile(url, ids["applicant"])
    role(url, ids["shopkeeper"], "shop")
    shop_row(url, ids["shopkeeper"])
    role(url, ids["admin"], "admin")
    _exec(url, "UPDATE users SET kyc_deadline = ?", (NOW,))
    with caplog.at_level(logging.WARNING):
        upgrade(url, "0012")
    return url, ids, caplog.text


def test_account_type_is_the_highest_approved_role(migrated):
    url, ids, _ = migrated
    users = by_id(url, "users")
    expected = {"student": "user", "active_student": "user", "closed_student": "user", "courier": "delivery", "applicant": "user", "shopkeeper": "shop", "admin": "admin"}
    assert {k: users[v]["account_type"] for k, v in ids.items()} == expected
    assert "user_roles" not in _tables(url)


def test_user_accounts_lose_the_nid_requirement(migrated):
    url, ids, _ = migrated
    users = by_id(url, "users")
    assert users[ids["student"]]["status"] == "active" and users[ids["student"]]["kyc_deadline"] is None
    assert users[ids["closed_student"]]["status"] == "closed"  # only reported: an admin decides
    assert users[ids["shopkeeper"]]["status"] == "pending_kyc" and users[ids["shopkeeper"]]["kyc_deadline"] is not None


def test_approval_moves_to_profile_and_shop(migrated):
    url, ids, _ = migrated
    profiles = by_id(url, "delivery_profiles", "user_id")
    assert profiles[ids["courier"]]["approval_status"] == "approved"
    assert profiles[ids["applicant"]]["approval_status"] == "pending"  # left as it was, on a user account
    assert [s["approval_status"] for s in select_all(url, "shops")] == ["approved"]
    assert {"account_type", "details_enc"} <= _columns(url, "pending_registrations")
    assert "account_type" in _columns(url, "kyc_submissions")


def test_report_names_ids_only_never_pii(migrated):
    _, ids, log = migrated
    assert "applications_left_behind: 1" in log and ids["applicant"] in log
    assert "closed_user_accounts: 1" in log and ids["closed_student"] in log
    # courier and shopkeeper held "user" + one other approved role: reported as multi-role, not merged
    assert "multi_role: 2" in log and ids["courier"] in log and ids["shopkeeper"] in log
    assert "@" not in log and "Migration Fixture" not in log


def test_same_email_may_exist_once_per_type(migrated):
    url, ids, _ = migrated
    student = by_id(url, "users")[ids["student"]]
    insert = (
        "INSERT INTO users (id, account_type, email_enc, email_idx, phone_enc, phone_idx, password_hash, full_name, status, must_change_password,"
        " failed_logins, rating_as_seller, rating_as_buyer, rating_count, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,0,0,0,0,?,?)"
    )
    row = (student["email_enc"], student["email_idx"], student["phone_enc"], student["phone_idx"], "x", "Again", "active", NOW, NOW)
    _exec(url, insert, (uuid.uuid4().hex, "delivery", *row))  # same email + phone, another type: allowed
    with pytest.raises(sqlite3.IntegrityError):
        _exec(url, insert, (uuid.uuid4().hex, "user", *row))  # same type: refused


def test_downgrade_restores_roles(migrated):
    url, ids, _ = migrated
    downgrade(url, "0011")
    assert "account_type" not in _columns(url, "users")
    held = {(r["user_id"], r["role"], r["status"]) for r in select_all(url, "user_roles")}
    assert (ids["courier"], "delivery", "approved") in held and (ids["shopkeeper"], "shop", "approved") in held
    assert (ids["student"], "user", "approved") in held
