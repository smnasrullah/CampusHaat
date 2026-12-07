"""A container image older than the database must say "rebuild", not only "Can't locate revision" in a restart loop.

Runs alembic against a throwaway SQLite file (never the shared test DB, never a dev DB)."""
import sqlite3

import pytest
from alembic.util import CommandError

from tests.test_migration_0011 import _url, upgrade


def test_upgrade_on_a_newer_database_says_to_rebuild(tmp_path):
    url = _url(tmp_path)
    upgrade(url, "head")
    with sqlite3.connect(url.split("///", 1)[1]) as db:
        db.execute("UPDATE alembic_version SET version_num = '9999'")
    with pytest.raises(CommandError, match=r"9999.*docker compose up -d --build"):
        upgrade(url, "head")
