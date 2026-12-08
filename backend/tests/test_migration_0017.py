"""Migration 0017: listing management columns, the stock check and the daily view marks.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
from tests.test_migration_0011 import _columns, _tables, _url, downgrade, upgrade

NEW = {"sold_marked_at", "archived_at", "archived_from", "removed_reason", "view_count"}


def test_upgrade_adds_columns_and_view_table(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0016")
    upgrade(url, "0017")
    assert NEW <= _columns(url, "listings")
    assert _columns(url, "listing_view_days") == {"id", "listing_id", "day", "visitor"}


def test_downgrade_and_upgrade_again(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0017")
    downgrade(url, "0016")
    assert "listing_view_days" not in _tables(url)
    assert not NEW & _columns(url, "listings")
    upgrade(url, "0017")
    assert "listing_view_days" in _tables(url)
