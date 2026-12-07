"""Migration 0013: chat bodies encrypted at rest, seq numbering, report_messages, downgrade decrypts back.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.core import msgcrypto
from tests.test_migration_0011 import _columns, _path, _tables, _url, downgrade, insert_raw_user, select_all, upgrade

T0 = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)


def _exec(url: str, sql: str, args: tuple = ()) -> None:
    con = sqlite3.connect(_path(url))
    try:
        con.execute(sql, args)
        con.commit()
    finally:
        con.close()


def _message(url: str, conv: str, sender: str | None, body: str, at: datetime, *, system: bool = False) -> str:
    mid = uuid.uuid4().hex
    _exec(
        url,
        "INSERT INTO messages (id, conversation_id, sender_id, body, attachments, is_system, system_code, system_params, created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (mid, conv, sender, body, "[]", int(system), "order.placed" if system else None, "{}", at.isoformat()),
    )
    return mid


@pytest.fixture
def migrated(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0012")
    a = insert_raw_user(url, status="active", totp_confirmed_at=None)
    b = insert_raw_user(url, status="active", totp_confirmed_at=None)
    conv = uuid.uuid4().hex
    _exec(url, "INSERT INTO conversations (id, kind, created_at, updated_at) VALUES (?,?,?,?)", (conv, "direct", T0.isoformat(), T0.isoformat()))
    for uid in (a, b):
        _exec(url, "INSERT INTO conversation_members (id, conversation_id, user_id) VALUES (?,?,?)", (uuid.uuid4().hex, conv, uid))
    # inserted out of order on purpose: seq must follow created_at
    m2 = _message(url, conv, b, "second", T0 + timedelta(minutes=2))
    m1 = _message(url, conv, a, "first message", T0 + timedelta(minutes=1))
    m3 = _message(url, conv, None, "Order placed.", T0 + timedelta(minutes=3), system=True)
    rid = uuid.uuid4().hex
    _exec(
        url,
        "INSERT INTO reports (id, reporter_id, target_type, target_id, reason, evidence_keys, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (rid, a, "message", m2, "abuse", "[]", "open", T0.isoformat(), T0.isoformat()),
    )
    upgrade(url, "0013")
    return url, {"conv": conv, "a": a, "b": b, "m1": m1, "m2": m2, "m3": m3, "report": rid}


def _dek(url: str, conv: str) -> bytes:
    (row,) = [r for r in select_all(url, "conversation_keys") if r["conversation_id"] == conv]
    assert row["version"] == 1 and row["kek_id"] == msgcrypto.wrapper().kek_id
    return msgcrypto.wrapper().unwrap(row["wrapped_dek"])


def test_bodies_are_encrypted_and_plaintext_is_gone(migrated):
    url, ids = migrated
    assert "body" not in _columns(url, "messages")
    assert {"body_ct", "nonce", "cipher", "key_version", "seq", "client_msg_id", "reply_to_id", "deleted_at"} <= _columns(url, "messages")
    # Freed pages keep old bytes until VACUUM (PostgreSQL: dead tuples). docs/06-SECURITY.md tells operators to
    # VACUUM FULL messages after this migration; with that done no copy of the text is left in the file.
    _exec(url, "VACUUM")
    raw = open(_path(url), "rb").read()  # noqa: SIM115 - the whole file
    assert b"first message" not in raw
    dek = _dek(url, ids["conv"])
    rows = {r["id"]: r for r in select_all(url, "messages")}
    for mid, sender, text in ((ids["m1"], ids["a"], b"first message"), (ids["m3"], None, b"Order placed.")):
        r = rows[mid]
        aad = msgcrypto.message_aad(uuid.UUID(ids["conv"]), uuid.UUID(mid), uuid.UUID(sender) if sender else None)
        assert r["cipher"] == msgcrypto.CIPHER
        assert msgcrypto.decrypt(dek, r["nonce"], r["body_ct"], aad) == text


def test_seq_follows_time_and_conversation_counter(migrated):
    url, ids = migrated
    rows = {r["id"]: r["seq"] for r in select_all(url, "messages")}
    assert (rows[ids["m1"]], rows[ids["m2"]], rows[ids["m3"]]) == (1, 2, 3)
    assert [c["last_seq"] for c in select_all(url, "conversations")] == [3]
    with pytest.raises(sqlite3.IntegrityError):  # seq is unique per conversation
        _exec(url, "UPDATE messages SET seq = 1 WHERE id = ?", (ids["m2"],))


def test_new_tables_and_columns(migrated):
    url, ids = migrated
    assert {"conversation_keys", "message_revisions", "report_messages"} <= _tables(url)
    assert {"request_state", "requested_by", "last_seq", "created_by"} <= _columns(url, "conversations")
    assert {"last_delivered_seq", "last_read_seq", "muted_until"} <= _columns(url, "conversation_members")
    assert {"chat_read_receipts", "chat_show_online"} <= _columns(url, "users")
    assert [c["request_state"] for c in select_all(url, "conversations")] == ["none"]
    assert [(r["report_id"], r["message_id"]) for r in select_all(url, "report_messages")] == [(ids["report"], ids["m2"])]


def test_downgrade_decrypts_back(migrated):
    url, ids = migrated
    downgrade(url, "0012")
    bodies = {r["id"]: r["body"] for r in select_all(url, "messages")}
    assert bodies == {ids["m1"]: "first message", ids["m2"]: "second", ids["m3"]: "Order placed."}
    assert "conversation_keys" not in _tables(url) and "seq" not in _columns(url, "messages")
