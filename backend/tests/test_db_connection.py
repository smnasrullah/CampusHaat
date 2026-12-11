"""Reaching the database: URL spellings a host hands out, the transaction pooler port, the connect timeout, the retry
at startup, /health/db and `python -m app.scripts.check_db`. Hosts and passwords here are made up."""
import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import db
from app.core.config import Settings
from app.services import readiness
from tests import helpers as h

HOST = "u:p%40ss@db.example.com:5432/app"
PG = f"postgresql+asyncpg://{HOST}"


def settings_for(url: str, **kw) -> Settings:
    return Settings(_env_file=None, database_url=url, **kw)


# ------------------------------------------------------------ the URL
@pytest.mark.parametrize("url", [f"postgres://{HOST}", f"postgresql://{HOST}", PG, f'  "{PG}"  ', f"'{PG}'\n"])
def test_every_spelling_of_a_postgres_url_uses_asyncpg(url):
    assert settings_for(url).database_url == PG


@pytest.mark.parametrize(("mode", "ssl"), [("require", "require"), ("verify-full", "verify-full"), ("disable", "disable"), ("allow", "prefer")])
def test_sslmode_in_the_url_becomes_db_ssl(mode, ssl):
    s = settings_for(f"postgres://{HOST}?sslmode={mode}")
    assert (s.database_url, s.db_ssl) == (PG, ssl)


def test_db_ssl_that_is_set_wins_over_the_url_and_other_parameters_stay():
    s = settings_for(f"{PG}?sslmode=disable&application_name=x", db_ssl="verify-full")
    assert (s.database_url, s.db_ssl) == (f"{PG}?application_name=x", "verify-full")


def test_sqlite_and_local_urls_are_left_alone():
    for url in ("sqlite+aiosqlite:///x.db", "sqlite+aiosqlite:////tmp/a b.db", "postgresql+asyncpg://campushaat:campushaat@localhost:5432/campushaat"):
        s = settings_for(url)
        assert (s.database_url, s.db_ssl) == (url, "")


def test_a_normalised_url_builds_an_engine_and_keeps_the_encoded_password():
    s = settings_for(f"postgres://{HOST}?sslmode=require")
    engine = create_async_engine(s.database_url, **db.engine_options(s))
    assert engine.url.password == "p@ss" and engine.url.drivername == "postgresql+asyncpg"


# ------------------------------------------------------------ pooler and timeout
def test_port_6543_is_a_transaction_pooler_even_when_db_pooler_is_not_set():
    s = settings_for("postgresql+asyncpg://u:p@x.pooler.supabase.com:6543/postgres")
    assert db.connect_args(s)["statement_cache_size"] == 0 and db.connect_args(s)["prepared_statement_cache_size"] == 0
    assert db.session_sql(s) == []


def test_the_session_pooler_port_keeps_statement_caches_and_timeouts():
    s = settings_for("postgresql+asyncpg://u:p@x.pooler.supabase.com:5432/postgres")
    assert "statement_cache_size" not in db.connect_args(s) and db.session_sql(s)


def test_connecting_gives_up_after_db_connect_timeout():
    assert db.connect_args(settings_for(PG))["timeout"] == 10
    assert db.connect_args(settings_for(PG, db_connect_timeout=3))["timeout"] == 3


# ------------------------------------------------------------ retry
class Flaky:
    def __init__(self, *errors):
        self.errors, self.calls = list(errors), 0

    async def __call__(self):
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)
        return "ok"


@pytest.fixture
def no_wait(monkeypatch):
    monkeypatch.setattr(db, "RETRY_DELAYS", (0, 0, 0, 0))


async def test_a_database_that_is_not_up_yet_is_asked_again(no_wait):
    attempt = Flaky(ConnectionRefusedError(), TimeoutError())
    assert await db.retry_connect(attempt) == "ok" and attempt.calls == 3


async def test_retrying_stops_after_five_attempts(no_wait):
    attempt = Flaky(*[OSError("down")] * 9)
    with pytest.raises(OSError):
        await db.retry_connect(attempt)
    assert attempt.calls == 5


async def test_a_wrong_password_is_not_retried(no_wait):
    import asyncpg

    attempt = Flaky(asyncpg.InvalidPasswordError("no"))
    with pytest.raises(asyncpg.InvalidPasswordError):
        await db.retry_connect(attempt)
    assert attempt.calls == 1


# ------------------------------------------------------------ /health/db
async def test_health_db_answers_how_long_the_database_took(client):
    r = await client.get("http://test/health/db")
    assert r.status_code == 200 and r.json()["ok"] is True and isinstance(r.json()["ms"], int), r.text


async def test_health_db_names_only_the_kind_of_failure(client, monkeypatch):
    async def down():
        raise ConnectionRefusedError("secret-host refused user secret-user")

    monkeypatch.setattr(db, "ping", down)
    r = await client.get("http://test/health/db")
    assert r.status_code == 503 and r.json() == {"ok": False, "error": "ConnectionRefusedError"}, r.text


# ------------------------------------------------------------ check_db
async def test_check_db_says_the_connection_is_ok(capsys):
    from app.scripts import check_db

    await h.stamp(readiness.head_revision())  # the test database is built without alembic
    assert await check_db.run(settings_for(db.get_settings().database_url)) == 0
    assert "DB connection OK" in capsys.readouterr().out


async def test_check_db_hides_the_password_and_the_error_text(capsys):
    from app.scripts import check_db

    code = await check_db.run(settings_for("postgresql+asyncpg://u:hunter2secret@127.0.0.1:1/x"))
    out = capsys.readouterr().out
    assert code == 1 and "hunter2secret" not in out and "***" in out
    assert "ConnectionRefusedError" in out or "OSError" in out or "TimeoutError" in out


# ------------------------------------------------------------ an "@" typed into the password as it is
def test_an_unencoded_at_sign_in_the_password_is_encoded():
    s = settings_for("postgres://u:first@second?x@db.example.com:5432/app?sslmode=require")
    assert s.database_url == "postgresql+asyncpg://u:first%40second?x@db.example.com:5432/app" and s.db_ssl == "require"


def test_an_at_sign_in_a_parameter_does_not_move_the_host():
    s = settings_for(f"{PG}?sslmode=require&application_name=a@b")
    assert (s.database_url, s.db_ssl) == (f"{PG}?application_name=a@b", "require")


async def test_check_db_shows_no_part_of_a_password_with_an_at_sign(capsys):
    from app.scripts import check_db

    await check_db.run(settings_for("postgresql+asyncpg://u:hunter2@secrettail@127.0.0.1:1/x"))
    out = capsys.readouterr().out
    assert "secrettail" not in out and "hunter2" not in out
