"""The database engine. Settings come from env (core/config.py "database connections"; docs/RUNBOOK.md "Database").

- pool_pre_ping + pool_recycle: managed Postgres and poolers close idle connections (often after 5 min); a dead one is
  replaced before a request uses it instead of failing that request.
- DB_POOLER=transaction (PgBouncer, Supabase pooler on :6543): prepared-statement caches off (each transaction may land
  on another server connection) and no per-connection SET (it would stick to a server connection other clients share).
- Statement and idle-in-transaction timeouts: no request can hold a connection for ever.
"""
import logging
import uuid
from collections.abc import AsyncIterator

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import Settings, get_settings

log = logging.getLogger("campushaat.db")


def _is_sqlite(s: Settings) -> bool:
    return s.database_url.startswith("sqlite")


def connect_args(s: Settings) -> dict:
    """asyncpg arguments shared by the app and the migrations."""
    if _is_sqlite(s):
        return {}
    args: dict = {}
    if s.db_ssl:
        args["ssl"] = s.db_ssl
    if s.db_pooler == "transaction":
        args["statement_cache_size"] = 0  # asyncpg's own cache
        args["prepared_statement_cache_size"] = 0  # SQLAlchemy's
        args["prepared_statement_name_func"] = lambda: f"__asyncpg_{uuid.uuid4().hex}__"  # no clash between clients
    return args


def engine_options(s: Settings) -> dict:
    # hide_parameters: a database error in the log must not carry row values (names, messages, indexes)
    o: dict = {"pool_pre_ping": True, "future": True, "hide_parameters": True}
    if _is_sqlite(s):
        return o
    o.update(pool_size=s.db_pool_size, max_overflow=s.db_max_overflow, pool_timeout=s.db_pool_timeout, pool_recycle=s.db_pool_recycle,
             connect_args=connect_args(s))
    return o


def session_sql(s: Settings) -> list[str]:
    """Run on every new server connection (never behind a transaction pooler)."""
    if _is_sqlite(s) or s.db_pooler == "transaction":
        return []
    sql = []
    if s.db_statement_timeout_ms:
        sql.append(f"SET statement_timeout = {int(s.db_statement_timeout_ms)}")
    if s.db_idle_in_tx_timeout_ms:
        sql.append(f"SET idle_in_transaction_session_timeout = {int(s.db_idle_in_tx_timeout_ms)}")
    return sql


def pool_budget(s: Settings, workers: int) -> tuple[int, str | None]:
    """Connections this API can open at most, and a warning when that is more than the server allows."""
    total = workers * (s.db_pool_size + s.db_max_overflow)
    if s.db_max_connections and total > s.db_max_connections:
        return total, (f"database pool: {workers} worker(s) x ({s.db_pool_size} + {s.db_max_overflow} overflow) = {total} "
                       f"connections exceeds DB_MAX_CONNECTIONS={s.db_max_connections}; lower DB_POOL_SIZE / DB_MAX_OVERFLOW")
    return total, None


def run_on_connect(target: AsyncEngine, statements: list[str]) -> None:
    """Run `statements` once on every new connection (the async adapter's cursor is synchronous here)."""
    if not statements:
        return

    @event.listens_for(target.sync_engine, "connect")
    def _on_connect(dbapi_connection, _record) -> None:
        cursor = dbapi_connection.cursor()
        for statement in statements:
            cursor.execute(statement)
        cursor.close()


_settings = get_settings()
engine = create_async_engine(_settings.database_url, **engine_options(_settings))
run_on_connect(engine, session_sql(_settings))

SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
