"""Migration 0022: a payout can be reversed. Runs alembic against a throwaway SQLite file (never a dev DB)."""
from tests.test_migration_0011 import _columns, _url, downgrade, upgrade

NEW = {"failed_reason", "failed_at", "failed_by"}


def test_upgrade_downgrade_upgrade(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0022")
    assert NEW <= set(_columns(url, "payouts"))
    downgrade(url, "0021")
    assert not NEW & set(_columns(url, "payouts"))
    upgrade(url, "0022")
    assert NEW <= set(_columns(url, "payouts"))
