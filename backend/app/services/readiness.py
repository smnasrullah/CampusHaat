"""Can this API do its job? The database answers, its schema matches the code and the reference data is there. Used by
/health/ready, the startup checks and `python -m app.scripts.doctor`."""
import asyncio
import logging
from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import SessionLocal, engine, retry_connect
from app.models import Area, Category, Institution

TIMEOUT = 5.0  # seconds: a check that hangs is a failed check
SEED_HINT = "run `make migrate seed`"
DATABASE_HINT = "start it with `make db-up` (Docker must be running) and check DATABASE_URL and POSTGRES_PASSWORD in .env"
BACKEND = Path(__file__).resolve().parents[2]
log = logging.getLogger("campushaat")


def _scripts() -> ScriptDirectory:
    config = Config()
    config.set_main_option("script_location", str(BACKEND / "alembic"))
    return ScriptDirectory.from_config(config)


def head_revision() -> str:
    return _scripts().get_current_head() or ""


async def current_revision() -> str | None:
    """The migration the database is at; None when nothing was ever migrated."""
    async with engine.connect() as conn:
        return await conn.run_sync(lambda c: MigrationContext.configure(c).get_current_revision())


def schema_problem(current: str | None) -> str | None:
    """What is wrong with a database at `current`, and what to do; None when it matches the code."""
    head = head_revision()
    if current == head:
        return None
    if current is not None and current not in {r.revision for r in _scripts().walk_revisions()}:
        return f"the database is at migration {current}, which this code (head {head}) does not have: update the code and rebuild (docker compose up -d --build)"
    return f"the database is at migration {current or 'nothing'} but this code needs {head}: run `make migrate`"


async def reference_counts(db: AsyncSession) -> dict[str, int]:
    return {
        "institutions": (await db.execute(select(func.count()).select_from(Institution).where(Institution.is_active))).scalar_one(),
        "areas": (await db.execute(select(func.count()).select_from(Area))).scalar_one(),
        "categories": (await db.execute(select(func.count()).select_from(Category))).scalar_one(),
    }


async def _counts() -> dict[str, int]:
    async with SessionLocal() as db:
        return await reference_counts(db)


async def check() -> tuple[bool, dict]:
    """(ready, checks). The reason for a failure goes to the log, never to the caller (it can name hosts)."""
    try:
        counts = await asyncio.wait_for(_counts(), TIMEOUT)
        problem = schema_problem(await asyncio.wait_for(current_revision(), TIMEOUT))
    except Exception as exc:  # unreachable, wrong password, tables missing: all mean "not ready"
        log.warning("readiness: the database cannot be read (%s); is it running and migrated?", type(exc).__name__)
        return False, {"database": False}
    if problem:
        log.warning("readiness: %s", problem)
    return problem is None and all(counts.values()), {"database": True, "migrations": problem is None, **counts}


async def warn_if_unseeded() -> None:
    """At startup: say loudly what would otherwise show up as an empty university list."""
    try:
        counts = await asyncio.wait_for(_counts(), TIMEOUT)
    except Exception as exc:
        log.warning("reference data cannot be read (%s): run `make migrate seed`", type(exc).__name__)
        return
    for name, count in counts.items():
        if not count:
            log.warning("reference data missing: %s = 0 - %s", name, SEED_HINT)


async def check_on_startup() -> None:
    """A missing or outdated database must be said at startup, not discovered as a 500 in someone's sign-up.
    Production refuses to start; development warns and carries on."""
    reachable = True
    try:
        problem = schema_problem(await retry_connect(lambda: asyncio.wait_for(current_revision(), TIMEOUT)))
    except Exception as exc:  # the type only: the message can name hosts
        problem, reachable = f"the database cannot be reached ({type(exc).__name__}): {DATABASE_HINT}", False
    if problem:
        if get_settings().env == "production":
            raise RuntimeError(problem)
        log.warning("%s", problem)
    if reachable:
        await warn_if_unseeded()
