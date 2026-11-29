"""Names shown next to things: the district above any area, the university behind an id. One query per call."""
import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models import Area, Institution

DISTRICT_LEVEL = 2  # division > district > upazila/thana > ...
DEEPEST = 4

Name = dict[str, str | None]


async def district_names(db: AsyncSession, area_ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, Name]:
    """{area id: the name of the district it is (in)}. Divisions have none."""
    ids = {a for a in area_ids if a}
    if not ids:
        return {}
    chain = [Area, *(aliased(Area) for _ in range(DEEPEST - DISTRICT_LEVEL))]  # the area and the areas above it
    stmt = select(chain[0].id, *(c for a in chain for c in (a.level, a.name_en, a.name_bn)))
    for child, parent in zip(chain, chain[1:], strict=False):
        stmt = stmt.outerjoin(parent, parent.id == child.parent_id)
    found: dict[uuid.UUID, Name] = {}
    for area_id, *columns in (await db.execute(stmt.where(chain[0].id.in_(ids)))).all():
        for level, name_en, name_bn in zip(columns[::3], columns[1::3], columns[2::3], strict=True):
            if level == DISTRICT_LEVEL:
                found[area_id] = {"name_en": name_en, "name_bn": name_bn}
    return found


async def institution_names(db: AsyncSession, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, Name]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    rows = await db.execute(select(Institution.id, Institution.name_en, Institution.name_bn).where(Institution.id.in_(wanted)))
    return {i: {"name_en": en, "name_bn": bn} for i, en, bn in rows.all()}
