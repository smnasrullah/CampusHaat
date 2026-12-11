import asyncio

from alembic import context
from alembic.util import CommandError
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import get_settings
from app.core.db import connect_args, retry_connect
from app.models import Base

target_metadata = Base.metadata
url = get_settings().database_url


def do_run(connection):
    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True, render_as_batch=url.startswith("sqlite"))
    try:
        with context.begin_transaction():
            context.run_migrations()
    except CommandError as exc:
        if "Can't locate revision" not in str(exc):
            raise
        # typically a container built before the newest migration, restarting for ever against a newer database
        raise CommandError(
            f"{exc}. The database is newer than this code: update the code and rebuild (docker compose up -d --build). "
            "Do not downgrade or delete the database."
        ) from exc


async def run_online():
    # same SSL and pooler handling as the app (core/db.py), but no statement timeout: a migration may take long
    engine = create_async_engine(url, connect_args=connect_args(get_settings()))
    conn = await retry_connect(lambda: engine.connect())  # only connecting is retried, never a migration
    try:
        await conn.run_sync(do_run)
    finally:
        await conn.close()
        await engine.dispose()


if context.is_offline_mode():
    context.configure(url=url, target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    asyncio.run(run_online())
