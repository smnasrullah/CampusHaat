"""Migration 0023: internal notes on support chats. Runs alembic against a throwaway SQLite file (never a dev DB)."""
from tests.test_migration_0011 import _columns, _tables, _url, downgrade, upgrade


def test_upgrade_downgrade_upgrade(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0023")
    assert {"id", "conversation_id", "author_id", "nonce", "body_ct", "key_version", "created_at"} <= _columns(url, "support_notes")
    downgrade(url, "0022")
    assert "support_notes" not in _tables(url)
    upgrade(url, "0023")
    assert "support_notes" in _tables(url)
