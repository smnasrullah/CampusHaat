import os
import shutil
import tempfile

_TMP = tempfile.mkdtemp(prefix="ch_test_")
# TEST_DATABASE_URL: run the suite on a THROWAWAY PostgreSQL (tables are dropped and recreated for every test;
# never point it at a database with real data). The concurrency tests only run there.
_DB_URL = os.environ.get("TEST_DATABASE_URL") or f"sqlite+aiosqlite:///{_TMP}/test.db"
os.environ.update(
    ENV="test",
    DATABASE_URL=_DB_URL,
    STORAGE_DIR=f"{_TMP}/storage",
    STORAGE_BACKEND="local",  # a developer's .env must never point tests at a real bucket
    RATE_LIMIT_ENABLED="false",
    SECRET_KEY="test-secret-key-test-secret-key-1234",
    HMAC_KEY="test-hmac-key-test-hmac-key-12345",
    # never reach real Redis, mail or Cloudflare from tests, whatever a developer's .env says
    REDIS_URL="",
    ENCRYPTION_KEY="",  # dev key; a developer's real key must not be used (or needed) by tests
    ENCRYPTION_KEYS="",
    EMAIL_BACKEND="memory",
    CAPTCHA_BACKEND="disabled",
    PUSH_BACKEND="memory",  # never reach a real push service
    TRUSTED_PROXIES="[]",
    FRONTEND_BASE_URL="http://web.test",
)

import httpx  # noqa: E402
import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core import security  # noqa: E402
from app.core.db import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402
from app.seed.seed import seed_reference  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _cleanup():
    yield
    shutil.rmtree(_TMP, ignore_errors=True)


_SQLITE_FILE = f"{_TMP}/test.db"
_TEMPLATE = f"{_TMP}/template.db"


async def _empty_database() -> None:
    """Tables created and the reference data (areas, universities, categories) in. The expensive part of a test's set-up."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.execute(text("DROP TABLE IF EXISTS alembic_version"))  # not a model: a test that stamps it must not leak
        await conn.run_sync(Base.metadata.create_all)
    async with SessionLocal() as db:
        await seed_reference(db)


@pytest_asyncio.fixture(autouse=True)
async def fresh_db(request):
    if _DB_URL.startswith("sqlite"):
        # Built and seeded once, then every test starts from a byte copy of that file (about 25 minutes -> a few for the suite).
        # PostgreSQL keeps dropping and recreating: the row locks and constraints it checks must be the real ones.
        await engine.dispose()  # no open connection may hold the file while it is replaced
        if not os.path.exists(_TEMPLATE):
            await _empty_database()
            await engine.dispose()
            shutil.copyfile(_SQLITE_FILE, _TEMPLATE)
        else:
            shutil.copyfile(_TEMPLATE, _SQLITE_FILE)
    else:
        await _empty_database()
    from app.core import events, kv, messaging, realtime, webpush
    from app.core.ratelimit import reset_rate_limits

    kv.set_backend(kv.memory)
    reset_rate_limits()
    realtime.set_broker(realtime.MemoryBroker())
    messaging.outbox.clear()
    webpush.outbox.clear()
    webpush.gone_endpoints.clear()
    webpush.failing_endpoints.clear()
    yield
    await events.drain()
    if request.node.get_closest_marker("ledger_tampered"):  # the test broke the ledger on purpose
        return
    # every test, whatever it did: the ledger balances and agrees with payments / payouts / refunds
    from app.services import reconciliation

    async with SessionLocal() as db:
        rep = await reconciliation.report(db)
    assert rep["ok"], rep["issues"]


@pytest_asyncio.fixture
async def live_server():
    """The app on a real local port (WebSockets cannot go through the in-process HTTP transport). Yields the ws URL."""
    import asyncio

    import uvicorn

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, lifespan="off", log_level="warning"))
    task = asyncio.create_task(server.serve())
    while not server.started:
        assert not task.done(), "test server did not start"
        await asyncio.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    yield f"ws://127.0.0.1:{port}/api/v1/ws"
    server.should_exit = True
    await task


@pytest.fixture
def count_queries():
    """with count_queries() as statements: ...  -> every SQL statement sent to the database."""
    from contextlib import contextmanager

    from sqlalchemy import event

    @contextmanager
    def counting():
        statements: list[str] = []

        def record(conn, cursor, statement, *args):
            statements.append(statement)

        event.listen(engine.sync_engine, "before_cursor_execute", record)
        try:
            yield statements
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", record)

    return counting


@pytest_asyncio.fixture
async def client():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1") as c:
        yield c


@pytest.fixture
def kv_clock(monkeypatch):
    """Move the KV store's clock (OTP expiry, cooldowns, rate windows): kv_clock["t"] += seconds."""
    import time

    from app.core import kv

    state = {"t": time.time()}
    monkeypatch.setattr(kv, "_clock", lambda: state["t"])
    return state


@pytest.fixture
def settings(monkeypatch):
    """Change a setting for one test: settings(captcha_backend="turnstile")."""
    from app.core.config import get_settings

    s = get_settings()

    def apply(**kw):
        for k, v in kw.items():
            monkeypatch.setattr(s, k, v)
        return s

    return apply


@pytest.fixture
def email_otp_on(settings):
    """Gmail OTP switched on (it is OFF by default), mail captured in the memory outbox."""
    return settings(verification_methods="totp,email_otp", email_backend="memory")


@pytest.fixture
def bkash(monkeypatch, settings):
    """bKash in api mode against tests/fake_bkash.py (no network). Yields the fake to drive and inspect."""
    from app.services.payment_providers import bkash as provider
    from tests.fake_bkash import CREDS, FakeBkash

    fake = FakeBkash()
    settings(payment_mode_bkash="api", **CREDS)
    monkeypatch.setattr(provider, "TRANSPORT", httpx.MockTransport(fake.handler))
    return fake


@pytest.fixture(autouse=True)
def totp_clock(monkeypatch):
    """Each TOTP code consumed moves the TOTP clock one step so replay protection never trips tests."""
    import time

    state = {"t": time.time()}
    monkeypatch.setattr(security, "_totp_time", lambda: state["t"])
    return state
