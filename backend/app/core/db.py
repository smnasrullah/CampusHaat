from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings

_settings = get_settings()
_pool = {} if _settings.database_url.startswith("sqlite") else {"pool_size": _settings.db_pool_size, "max_overflow": _settings.db_max_overflow}
# hide_parameters: a database error in the log must not carry row values (names, messages, indexes)
engine = create_async_engine(_settings.database_url, pool_pre_ping=True, future=True, hide_parameters=True, **_pool)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
