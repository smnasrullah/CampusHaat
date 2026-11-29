"""Idempotent reference-data seed (areas, institutions, categories). Safe to run repeatedly.

    python -m app.seed.seed
"""
import asyncio
import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import SessionLocal
from app.models import Area, Category, Institution
from app.models.enums import InstitutionKind, ListingKind

DATA = Path(__file__).parent / "data"


# Marker on rows seeded before the UGC/DGME reconciliation; those rows are upgraded once.
LEGACY_SOURCE = "wikipedia-lists (reconcile with UGC/DGHS before launch)"


def _fill_blanks(inst: Institution, row: dict, area: Area, by_slug: dict[str, Area]) -> bool:
    changed = False
    for field in ("name_bn", "website"):
        if row[field] and not getattr(inst, field):
            setattr(inst, field, row[field])
            changed = True
    if inst.source == LEGACY_SOURCE:
        # Move from the district down to the upazila/thana, unless the row was placed elsewhere.
        if inst.area_id in (None, by_slug[row["district_slug"]].id):
            inst.area_id = area.id
        inst.source = row["source"]
        changed = True
    return changed


async def seed_reference(db: AsyncSession) -> dict[str, int]:
    """Insert missing rows. Existing rows only get blank fields filled; admin values are never replaced."""
    created = {"areas": 0, "institutions": 0, "categories": 0, "updated": 0}

    # ---- areas
    by_slug: dict[str, Area] = {a.slug: a for a in (await db.execute(select(Area))).scalars()}
    for row in json.loads((DATA / "areas.json").read_text(encoding="utf-8")):
        slug = row["slug"]
        if slug in by_slug:
            if row["name_bn"] and not by_slug[slug].name_bn:
                by_slug[slug].name_bn = row["name_bn"]
                created["updated"] += 1
            continue
        parent = by_slug[row["parent"]] if row["parent"] else None
        area = Area(level=row["level"], name_en=row["name_en"], name_bn=row["name_bn"], slug=slug, parent_id=parent.id if parent else None)
        db.add(area)
        await db.flush()
        by_slug[slug] = area
        created["areas"] += 1

    # ---- institutions
    existing = {i.slug: i for i in (await db.execute(select(Institution))).scalars()}
    for row in json.loads((DATA / "institutions.json").read_text(encoding="utf-8")):
        area = by_slug[row["area_slug"]]
        inst = existing.get(row["slug"])
        if inst is None:
            db.add(
                Institution(
                    name_en=row["name_en"],
                    name_bn=row["name_bn"],
                    kind=InstitutionKind(row["kind"]),
                    city=row["city"],
                    ownership=row["ownership"],
                    slug=row["slug"],
                    area_id=area.id,
                    website=row["website"],
                    source=row["source"],
                    is_active=row["is_active"],
                )
            )
            created["institutions"] += 1
        elif inst.source != "admin" and _fill_blanks(inst, row, area, by_slug):
            created["updated"] += 1

    # ---- categories
    cat_slugs = {s for (s,) in (await db.execute(select(Category.slug))).all()}
    for top in json.loads((DATA / "categories.json").read_text(encoding="utf-8")):
        parent = None
        if top["slug"] not in cat_slugs:
            parent = Category(kind=ListingKind(top["kind"]), name_en=top["name_en"], name_bn=top["name_bn"], slug=top["slug"])
            db.add(parent)
            await db.flush()
            created["categories"] += 1
        else:
            parent = (await db.execute(select(Category).where(Category.slug == top["slug"]))).scalar_one()
        for i, ch in enumerate(top["children"]):
            if ch["slug"] in cat_slugs:
                continue
            db.add(Category(parent_id=parent.id, kind=ListingKind(top["kind"]), name_en=ch["name_en"], name_bn=ch["name_bn"], slug=ch["slug"], sort=i))
            created["categories"] += 1
    await db.commit()
    return created


async def main() -> None:
    async with SessionLocal() as db:
        print("seeded:", await seed_reference(db))


if __name__ == "__main__":
    asyncio.run(main())
