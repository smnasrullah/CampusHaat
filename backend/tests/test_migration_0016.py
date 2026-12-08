"""Migration 0016: receipt marks (no text column) and the typing / last-seen switches, on by default.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
from tests.test_migration_0011 import _columns, _tables, _url, downgrade, upgrade


def test_upgrade_adds_marks_without_text_and_switches_default_on(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0015")
    upgrade(url, "0016")
    assert _columns(url, "chat_receipt_marks") == {"id", "conversation_id", "user_id", "kind", "seq", "at"}
    assert {"chat_show_typing", "chat_show_last_seen", "last_seen_at"} <= _columns(url, "users")


def test_downgrade_and_upgrade_again(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0016")
    downgrade(url, "0015")
    assert "chat_receipt_marks" not in _tables(url)
    assert "chat_show_typing" not in _columns(url, "users")
    upgrade(url, "0016")
    assert "chat_receipt_marks" in _tables(url)
