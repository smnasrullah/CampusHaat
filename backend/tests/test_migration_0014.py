"""Migration 0014: support_reports (the "Report to admin" queue). Holds no message text.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
from tests.test_migration_0011 import _columns, _tables, _url, downgrade, upgrade

COLUMNS = {"id", "account_id", "conversation_id", "message_id", "category", "status", "assignee_id", "created_at", "updated_at", "resolved_at", "resolved_by"}


def test_upgrade_creates_the_queue_and_keeps_text_out_of_it(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0013")
    assert "support_reports" not in _tables(url)
    upgrade(url, "0014")
    assert _columns(url, "support_reports") == COLUMNS  # no body / text / link column: the text exists only as a message


def test_downgrade_drops_it_and_upgrade_again_works(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "0014")
    downgrade(url, "0013")
    assert "support_reports" not in _tables(url)
    assert "messages" in _tables(url)
    upgrade(url, "0014")
    assert "support_reports" in _tables(url)
