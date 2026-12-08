"""Migration 0019: courier working hours. Runs alembic against a throwaway SQLite file (never a dev DB)."""
from tests.test_migration_0011 import _columns, _url, downgrade, upgrade

NEW = {"work_days", "work_start", "work_end", "last_active_at"}


def test_upgrade_downgrade_upgrade(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0019")
    assert NEW <= _columns(url, "delivery_profiles")
    downgrade(url, "0018")
    assert not NEW & _columns(url, "delivery_profiles")
    upgrade(url, "0019")
    assert NEW <= _columns(url, "delivery_profiles")
