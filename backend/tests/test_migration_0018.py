"""Migration 0018: account self service. Runs alembic against a throwaway SQLite file (never a dev DB)."""
from tests.test_migration_0011 import _columns, _url, downgrade, upgrade


def test_upgrade_downgrade_upgrade(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0018")
    assert "institution_changed_at" in _columns(url, "profiles") and "hidden_with_account" in _columns(url, "listings")
    downgrade(url, "0017")
    assert "institution_changed_at" not in _columns(url, "profiles") and "hidden_with_account" not in _columns(url, "listings")
    upgrade(url, "0018")
    assert "hidden_with_account" in _columns(url, "listings")
