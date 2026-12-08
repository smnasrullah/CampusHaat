"""Migration 0020: stock history and the low-stock level. Runs alembic against a throwaway SQLite file (never a dev DB)."""
from tests.test_migration_0011 import _columns, _url, downgrade, upgrade

HISTORY = {"id", "listing_id", "change", "quantity_after", "reason", "actor_id", "order_id", "created_at"}


def test_upgrade_downgrade_upgrade(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0020")
    assert HISTORY <= _columns(url, "stock_movements") and "low_stock_at" in _columns(url, "listings")
    downgrade(url, "0019")
    assert "low_stock_at" not in _columns(url, "listings") and not _columns(url, "stock_movements")
    upgrade(url, "0020")
    assert HISTORY <= _columns(url, "stock_movements")
