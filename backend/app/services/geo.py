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
