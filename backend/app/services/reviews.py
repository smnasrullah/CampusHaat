"""Reading reviews back, and telling the person reviewed. (Writing one: api/routers/social.py.)"""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Contract, Order, Posting, Review, User
from app.models.enums import AccountType, ReviewContext
from app.services.common import notify


async def tell_reviewee(db: AsyncSession, review: Review, reviewee: User) -> None:
    """The notice opens the review itself: on the contract, in a student's "Reviews about me", or for a shop or
    courier (who have no such list) on the order."""
    payload: dict[str, object] = {"rating": review.rating}
    target = None
    if review.context == ReviewContext.CONTRACT:
        payload["contract_id"] = review.context_id
        target = ("contract_reviews", review.context_id)
    elif reviewee.account_type == AccountType.USER:
        target = ("review_received", review.id)
    else:
        target = ("order", review.context_id)
    await notify(db, reviewee.id, "review_new", target=target, **payload)


async def listed(db: AsyncSession, user: User, *, received: bool = False, limit: int = 100) -> list[dict]:
    """The reviews this account wrote, or (received) the ones written about it, with the other person's name."""
    mine, other = (Review.reviewee_id, "reviewer_id") if received else (Review.reviewer_id, "reviewee_id")
    stmt = select(Review).where(mine == user.id).order_by(Review.created_at.desc()).limit(limit)
    rows = list((await db.execute(stmt)).scalars())
    names = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_([getattr(r, other) for r in rows])))).all())
    contracts = [r.context_id for r in rows if r.context == ReviewContext.CONTRACT]
    orders = [r.context_id for r in rows if r.context != ReviewContext.CONTRACT]
    about = dict((await db.execute(select(Order.id, Order.order_no).where(Order.id.in_(orders)))).all())
    titles = select(Contract.id, Posting.title).join(Posting, Posting.id == Contract.posting_id).where(Contract.id.in_(contracts))
    about |= dict((await db.execute(titles)).all())
    fields = ("id", "reviewer_id", "reviewee_id", "context", "context_id", "rating", "comment", "reviewee_role", "created_at")
    return [{k: getattr(r, k) for k in fields} | {"other_name": names.get(getattr(r, other), ""), "about": about.get(r.context_id, "")} for r in rows]
