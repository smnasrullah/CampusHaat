"""Database engine. Hosting-safe: works with Supabase pooler (session/transaction mode), SSL,
sleepy free-tier connections and plain local Postgres/SQLite. No other module needs to change."""
import logging
import os
import ssl as _ssl
import uuid
from collections.abc import AsyncIterator

from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings

log = logging.getLogger("campushaat.db")
_settings = get_settings()


def build_engine_args(raw_url: str) -> tuple[str, dict]:
    """Normalise a DATABASE_URL and return (url, create_async_engine kwargs)."""
    url = make_url(raw_url.strip())
    # Hosts hand out postgres:// or postgresql:// ; we need the asyncpg driver.
    if url.drivername in ("postgres", "postgresql", "postgresql+psycopg2"):
        url = url.set(drivername="postgresql+asyncpg")

    kwargs: dict = {"future": True, "pool_pre_ping": True}
    if not url.drivername.startswith("postgresql+asyncpg"):
        return url.render_as_string(hide_password=False), kwargs  # sqlite etc. (tests)

    # asyncpg rejects libpq-style query params such as ?sslmode=require
    query = dict(url.query)
    sslmode = (query.pop("sslmode", None) or query.pop("ssl", None) or "") if isinstance(query.get("sslmode", ""), str) else ""
    query.pop("sslmode", None)
    query.pop("ssl", None)
    query.pop("pgbouncer", None)
    query.pop("connection_limit", None)
    url = url.set(query=query)

    host = url.host or ""
    is_local = host in ("localhost", "127.0.0.1", "::1", "db", "postgres")
    ssl_mode = (os.getenv("DB_SSL") or sslmode or ("disable" if is_local else "require")).lower()
    connect_args: dict = {"timeout": 10, "command_timeout": 30}  # fail fast instead of hanging
    if ssl_mode in ("disable", "false", "0", "off"):
        pass
    elif ssl_mode in ("verify-full", "verify-ca", "verify"):
        connect_args["ssl"] = _ssl.create_default_context()
    else:  # require / prefer / true -> encrypted, works with Supabase pooler certs
        ctx = _ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = _ssl.CERT_NONE
        connect_args["ssl"] = ctx

    # PgBouncer / Supabase pooler cannot use asyncpg prepared statements -> disable them.
    pooled = "pooler" in host or url.port == 6543 or os.getenv("DB_POOLER", "").lower() in ("1", "true", "yes")
    if pooled:
        connect_args["statement_cache_size"] = 0
        connect_args["prepared_statement_name_func"] = lambda: f"__asyncpg_{uuid.uuid4()}__"
        kwargs["connect_args_extra_query"] = {"prepared_statement_cache_size": "0"}

    extra_q = kwargs.pop("connect_args_extra_query", None)
    if extra_q:
        url = url.update_query_dict(extra_q)

    kwargs.update(
        connect_args=connect_args,
        pool_size=int(os.getenv("DB_POOL_SIZE", "5")),
        max_overflow=int(os.getenv("DB_MAX_OVERFLOW", "5")),
        pool_timeout=20,
        pool_recycle=int(os.getenv("DB_POOL_RECYCLE", "240")),  # drop connections before the host kills idle ones
    )
    return url.render_as_string(hide_password=False), kwargs


_url, _kwargs = build_engine_args(_settings.database_url)
engine = create_async_engine(_url, **_kwargs)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def check_db() -> dict:
    """Run SELECT 1 and report timing / a safe, secret-free error code."""
    import time

    from sqlalchemy import text

    t0 = time.perf_counter()
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return {"ok": True, "ms": round((time.perf_counter() - t0) * 1000)}
    except Exception as exc:  # never return the message: it may contain host/user
        log.warning("db check failed: %s: %s", type(exc).__name__, str(exc)[:300])
        return {"ok": False, "ms": round((time.perf_counter() - t0) * 1000), "error": type(exc).__name__}


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
