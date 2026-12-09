"""Phase 24, hosting stability: database engine settings per pooler, the connection budget, config that disagrees with
itself, /health/realtime, the realtime telemetry endpoint and the socket's answer when Redis is down."""
import json
import logging

import httpx
import pytest
from websockets.asyncio.client import connect

from app.core import db, realtime
from app.core.config import Settings
from app.core.errors import unavailable
from app.main import app
from tests import helpers as h
from tests.test_realtime import closed_with, ticket

PG = "postgresql+asyncpg://u:p@pooler.example.com:5432/app"


def opts(**kw):
    return db.engine_options(Settings(database_url=kw.pop("database_url", PG), **kw))


def test_sqlite_gets_no_pool_or_server_settings():
    o = opts(database_url="sqlite+aiosqlite:///x.db")
    assert "pool_size" not in o and "connect_args" not in o
    assert o["pool_pre_ping"] is True


def test_postgres_pool_is_checked_and_recycled_before_a_provider_drops_idle_connections():
    o = opts(db_pool_size=3, db_max_overflow=2, db_pool_timeout=7, db_pool_recycle=280)
    assert (o["pool_size"], o["max_overflow"], o["pool_timeout"], o["pool_recycle"], o["pool_pre_ping"]) == (3, 2, 7, 280, True)
    assert "statement_cache_size" not in o["connect_args"]  # session pooler / direct: prepared statements are fine


def test_transaction_pooler_turns_prepared_statement_caches_off():
    """PgBouncer / Supavisor on port 6543 hands each transaction a different server connection."""
    args = opts(db_pooler="transaction")["connect_args"]
    assert args["statement_cache_size"] == 0
    assert args["prepared_statement_cache_size"] == 0
    assert args["prepared_statement_name_func"]() != args["prepared_statement_name_func"]()


def test_ssl_is_passed_to_asyncpg_only_when_asked():
    assert opts(db_ssl="require")["connect_args"]["ssl"] == "require"
    assert "ssl" not in opts()["connect_args"]


def test_timeouts_are_set_per_connection_except_behind_a_transaction_pooler():
    assert db.session_sql(Settings(database_url=PG, db_statement_timeout_ms=30000, db_idle_in_tx_timeout_ms=60000)) == [
        "SET statement_timeout = 30000", "SET idle_in_transaction_session_timeout = 60000",
    ]
    assert db.session_sql(Settings(database_url=PG, db_pooler="transaction")) == []  # a SET would leak to other clients
    assert db.session_sql(Settings(database_url=PG, db_statement_timeout_ms=0, db_idle_in_tx_timeout_ms=0)) == []
    assert db.session_sql(Settings(database_url="sqlite+aiosqlite:///x.db")) == []


def test_connection_budget_warns_when_workers_times_pool_exceeds_the_limit():
    s = Settings(database_url=PG, db_pool_size=5, db_max_overflow=10, db_max_connections=20)
    total, warning = db.pool_budget(s, workers=2)
    assert total == 30 and "exceeds" in warning
    total, warning = db.pool_budget(Settings(database_url=PG, db_pool_size=3, db_max_overflow=2, db_max_connections=20), workers=1)
    assert total == 5 and warning is None
    assert db.pool_budget(Settings(database_url=PG), workers=1)[1] is None  # limit unknown: only logged


def test_emails_pointing_at_a_site_the_api_does_not_serve_is_reported():
    s = Settings(frontend_base_url="https://campus-haat-eta.vercel.app", cors_origins=["https://campushaat.vercel.app"])
    assert any("FRONTEND_BASE_URL" in p for p in s.origin_problems())
    s = Settings(frontend_base_url="https://campushaat.vercel.app/", cors_origins=["https://campushaat.vercel.app"])
    assert s.origin_problems() == []


async def root_client():
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def test_health_realtime_reports_the_broker_without_counts():
    realtime.set_broker(realtime.MemoryBroker())
    try:
        async with await root_client() as c:
            r = await c.get("/health/realtime")
        assert r.status_code == 200
        assert r.json() == {"status": "ok", "broker": "memory"}
    finally:
        realtime.set_broker(None)


async def test_health_realtime_is_503_when_redis_does_not_answer():
    class DeadRedis(realtime.MemoryBroker):
        kind = "redis"

        async def healthy(self) -> bool:
            return False

    realtime.set_broker(DeadRedis())
    try:
        async with await root_client() as c:
            r = await c.get("/health/realtime")
        assert r.status_code == 503 and r.json()["status"] == "degraded"
    finally:
        realtime.set_broker(None)


async def test_redis_down_closes_with_try_again_later_not_too_many(client, totp_clock, live_server):
    """1013: the client backs off normally and keeps polling; 4429 would read as a client fault in the logs."""
    class NoPubSub(realtime.MemoryBroker):
        async def start(self) -> None:
            raise unavailable()

    u = await h.register(client, totp_clock)
    realtime.set_broker(NoPubSub())
    try:
        async with connect(live_server) as ws:
            await ws.send(json.dumps({"type": "auth", "ticket": await ticket(client, u)}))
            assert await closed_with(ws) == 1013
    finally:
        realtime.set_broker(None)


DROP = {"code": 1006, "attempt": 3, "connected_ms": 120000, "hidden": True}


async def test_telemetry_logs_one_line_with_reason_codes_only(client, caplog):
    caplog.set_level(logging.INFO, logger="campushaat.realtime")
    r = await client.post("/telemetry/realtime", json=DROP)
    assert r.status_code == 204
    lines = [rec.getMessage() for rec in caplog.records if "realtime.drop" in rec.getMessage()]
    assert lines == ["realtime.drop code=1006 attempt=3 connected_ms=120000 hidden=True"]


@pytest.mark.parametrize("body", [{**DROP, "code": "1006; rm"}, {**DROP, "code": 99999}, {**DROP, "extra": "x" * 10}, {"code": 1006}])
async def test_telemetry_takes_nothing_but_the_reason_fields(client, body):
    assert (await client.post("/telemetry/realtime", json=body)).status_code == 422


async def test_telemetry_is_rate_limited(client, settings, kv_clock):
    settings(rate_limit_enabled=True, telemetry_per_ip_per_minute=3)
    codes = [(await client.post("/telemetry/realtime", json=DROP)).status_code for _ in range(4)]
    assert codes == [204, 204, 204, 429]


async def test_connect_hook_runs_on_every_new_connection(tmp_path):
    """The mechanics of the SET-on-connect hook through SQLAlchemy's async adapter (SQLite here; CI's PostgreSQL run
    executes the real SET statement_timeout on every connection of the suite)."""
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    eng = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'hook.db'}")
    db.run_on_connect(eng, ["PRAGMA user_version = 42"])
    try:
        async with eng.connect() as conn:
            assert (await conn.execute(text("PRAGMA user_version"))).scalar() == 42
    finally:
        await eng.dispose()


async def test_the_running_engine_applies_the_timeouts_on_postgres():
    from sqlalchemy import text

    if db.engine.dialect.name != "postgresql":
        pytest.skip("PostgreSQL only (CI runs it)")
    async with db.engine.connect() as conn:
        assert (await conn.execute(text("SHOW statement_timeout"))).scalar() == "30s"
