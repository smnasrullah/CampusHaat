"""Migration 0021: the shop's accept-within time. Runs alembic against a throwaway SQLite file (never a dev DB)."""
from tests.test_migration_0011 import _columns, _url, downgrade, upgrade


def test_upgrade_downgrade_upgrade(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0021")
    assert "accept_within_minutes" in _columns(url, "shops")
    downgrade(url, "0020")
    assert "accept_within_minutes" not in _columns(url, "shops")
    upgrade(url, "0021")
    assert "accept_within_minutes" in _columns(url, "shops")
