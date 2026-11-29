"""Recompute the normalised search columns of every listing and posting.

    python -m app.scripts.reindex_search

Needed after services/search_text.py or the searched fields change. Safe to re-run. Does not touch updated_at.
"""
import asyncio

from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.models import Listing, Posting
from app.models.search import search_values


async def reindex(batch: int = 500) -> dict[str, int]:
    counts: dict[str, int] = {}
    for model in (Listing, Posting):
        last, done = None, 0
        while True:
            async with SessionLocal() as db:
                stmt = select(model).order_by(model.id).limit(batch)
                if last is not None:
                    stmt = stmt.where(model.id > last)
                rows = (await db.execute(stmt)).scalars().all()
                if not rows:
                    break
                for row in rows:
                    await db.execute(
                        update(model.__table__).where(model.__table__.c.id == row.id).values(**search_values(model, row), updated_at=row.updated_at)
                    )
                await db.commit()
                last, done = rows[-1].id, done + len(rows)
        counts[model.__tablename__] = done
    return counts


if __name__ == "__main__":
    print(" ".join(f"{k}={v}" for k, v in asyncio.run(reindex()).items()))
