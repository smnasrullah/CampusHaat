"""Reading reviews back. (Writing one: api/routers/social.py.)"""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Contract, Order, Posting, Review, User
from app.models.enums import ReviewContext


async def written_by(db: AsyncSession, user: User, limit: int = 100) -> list[dict]:
    stmt = select(Review).where(Review.reviewer_id == user.id).order_by(Review.created_at.desc()).limit(limit)
    rows = list((await db.execute(stmt)).scalars())
    names = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_([r.reviewee_id for r in rows])))).all())
    contracts = [r.context_id for r in rows if r.context == ReviewContext.CONTRACT]
    orders = [r.context_id for r in rows if r.context != ReviewContext.CONTRACT]
    about = dict((await db.execute(select(Order.id, Order.order_no).where(Order.id.in_(orders)))).all())
    titles = select(Contract.id, Posting.title).join(Posting, Posting.id == Contract.posting_id).where(Contract.id.in_(contracts))
    about |= dict((await db.execute(titles)).all())
    fields = ("id", "reviewer_id", "reviewee_id", "context", "context_id", "rating", "comment", "reviewee_role", "created_at")
    return [{k: getattr(r, k) for k in fields} | {"reviewee_name": names.get(r.reviewee_id, ""), "about": about.get(r.context_id, "")} for r in rows]
