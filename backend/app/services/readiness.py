"""Can this API do its job? The database answers and the reference data is there. Used by /health/ready, the startup
log and `python -m app.scripts.doctor`."""
import asyncio
import logging

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import SessionLocal
from app.models import Area, Category, Institution

TIMEOUT = 5.0  # seconds: a check that hangs is a failed check
SEED_HINT = "run `make migrate seed`"
log = logging.getLogger("campushaat")


async def reference_counts(db: AsyncSession) -> dict[str, int]:
    return {
        "institutions": (await db.execute(select(func.count()).select_from(Institution).where(Institution.is_active))).scalar_one(),
        "areas": (await db.execute(select(func.count()).select_from(Area))).scalar_one(),
        "categories": (await db.execute(select(func.count()).select_from(Category))).scalar_one(),
    }


async def check() -> tuple[bool, dict]:
    """(ready, checks). The reason for a failure goes to the log, never to the caller (it can name hosts)."""

    async def counts() -> dict[str, int]:
        async with SessionLocal() as db:
            return await reference_counts(db)

    try:
        found = await asyncio.wait_for(counts(), TIMEOUT)
    except Exception as exc:  # unreachable, wrong password, tables missing: all mean "not ready"
        log.warning("readiness: the database cannot be read (%s); is it running and migrated?", type(exc).__name__)
        return False, {"database": False}
    return all(found.values()), {"database": True, **found}


async def warn_if_unseeded() -> None:
    """At startup: say loudly what would otherwise show up as an empty university list."""
    _, checks = await check()
    for name, count in checks.items():
        if name != "database" and not count:
            log.warning("reference data missing: %s = 0 - %s", name, SEED_HINT)
