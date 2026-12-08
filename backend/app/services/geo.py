"""Area tree helpers (Division > District > Upazila/Thana > Neighbourhood)."""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Area


async def area_with_descendants(db: AsyncSession, area_id: uuid.UUID) -> list[uuid.UUID]:
    """Filtering by a division/district must also match everything below it."""
    ids, frontier = {area_id}, [area_id]
    while frontier:
        rows = (await db.execute(select(Area.id).where(Area.parent_id.in_(frontier)))).scalars().all()
        frontier = [r for r in rows if r not in ids]
        ids.update(frontier)
    return list(ids)


async def area_with_ancestors(db: AsyncSession, area_ids: set[uuid.UUID]) -> set[uuid.UUID]:
    """The areas and everything above them: whoever serves one of these serves the given places."""
    ids, frontier = set(area_ids), list(area_ids)
    while frontier:
        parents = (await db.execute(select(Area.parent_id).where(Area.id.in_(frontier), Area.parent_id.is_not(None)))).scalars().all()
        frontier = [p for p in set(parents) if p not in ids]
        ids.update(frontier)
    return ids
