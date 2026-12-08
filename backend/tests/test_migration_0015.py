"""Migration 0015: notification targets, backfilled from type + payload (the rules the browser used before).

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
import json
import sqlite3
import uuid
from datetime import UTC, datetime

from app.services.notification_targets import target_for
from tests.test_migration_0011 import _columns, _path, _url, downgrade, upgrade

ORDER, CONV, CONTRACT, POSTING = (str(uuid.uuid4()) for _ in range(4))
ROWS = [
    ("order_new", {"order_id": ORDER, "order_no": "CH-1"}, "order", ORDER),
    ("message", {"conversation_id": CONV}, "conversation", CONV),
    ("proposal_accepted", {"posting_id": POSTING, "contract_id": CONTRACT}, "contract", CONTRACT),
    ("job_invite", {"posting_id": POSTING, "title": "x"}, "posting", POSTING),
    ("payout_paid", {"amount": "10.00", "order_id": ORDER}, "wallet", None),
    ("kyc_rejected", {}, "kyc", None),
    ("role_approved", {"role": "shop"}, "console", None),
    ("role_approved", {"role": "user"}, "home", None),
    ("email_claim_filed", {}, "add_email_method", None),
    ("recovery_pending", {"recovery_id": ORDER}, "admin_recovery", None),
    ("order_status", {"order_id": "not-a-uuid"}, "home", None),
    ("review_new", {"rating": "5"}, "home", None),
]


def _insert(url: str) -> dict[str, tuple[str, str | None]]:
    con = sqlite3.connect(_path(url))
    expected = {}
    try:
        uid = uuid.uuid4().hex
        con.execute("PRAGMA foreign_keys=OFF")
        for type_, payload, kind, tid in ROWS:
            nid = uuid.uuid4().hex
            con.execute("INSERT INTO notifications (id, user_id, type, payload, read_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)",
                        (nid, uid, type_, json.dumps(payload), datetime(2026, 12, 1, tzinfo=UTC).isoformat()))
            expected[nid] = (kind, tid)
        con.commit()
    finally:
        con.close()
    return expected


def test_upgrade_backfills_every_row_from_its_type_and_payload(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0014")
    expected = _insert(url)
    upgrade(url, "0015")
    assert {"target_kind", "target_id"} <= _columns(url, "notifications")
    con = sqlite3.connect(_path(url))
    try:
        got = {nid: (kind, tid) for nid, kind, tid in con.execute("SELECT id, target_kind, target_id FROM notifications")}
    finally:
        con.close()
    for nid, (kind, tid) in expected.items():
        assert got[nid][0] == kind
        assert (uuid.UUID(got[nid][1]) if got[nid][1] else None) == (uuid.UUID(tid) if tid else None)


def test_the_frozen_rules_match_the_live_registry():
    for type_, payload, kind, tid in ROWS:
        assert target_for(type_, payload) == (kind, uuid.UUID(tid) if tid else None)


def test_downgrade_and_upgrade_again(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0015")
    downgrade(url, "0014")
    assert "target_kind" not in _columns(url, "notifications")
    upgrade(url, "0015")
    assert "target_kind" in _columns(url, "notifications")
