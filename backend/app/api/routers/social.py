"""Reviews, member profiles (signed-in only: they name people), reports. (Chat: routers/chat.py; notifications: routers/notifications.py.)"""
import uuid

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select

from app.core.deps import DB, ActiveUser, CurrentUser, audit
from app.core.errors import bad_request, forbidden, not_found
from app.core.ratelimit import RateLimit
from app.models import Contract, Order, Report, Review, User
from app.models.enums import AccountStatus, OrderStatus, ReportTarget, ReviewContext
from app.schemas.api import MyReviewOut, PublicUserOut, ReportIn, ReportOut, ReviewIn, ReviewOut
from app.services import chat, reviews
from app.services.common import notify

router = APIRouter(tags=["social"])


# ---------------------------------------------------------------- reviews
@router.post("/reviews", response_model=ReviewOut, status_code=201)
async def create_review(body: ReviewIn, db: DB, user: ActiveUser, request: Request):
    reviewee_id: uuid.UUID
    role: str
    if body.context in (ReviewContext.ORDER, ReviewContext.DELIVERY):
        o = (await db.execute(select(Order).where(Order.id == body.context_id))).scalar_one_or_none()
        if o is None or o.status != OrderStatus.COMPLETED:
            raise bad_request("order_not_completed")
        if body.context == ReviewContext.ORDER:
            if user.id == o.buyer_id:
                reviewee_id, role = o.seller_id, "seller"
            elif user.id == o.seller_id:
                reviewee_id, role = o.buyer_id, "buyer"
            else:
                raise forbidden("not_order_participant")
        else:
            if user.id != o.buyer_id or o.courier_id is None:
                raise forbidden("only_buyer_reviews_courier")
            reviewee_id, role = o.courier_id, "courier"
    else:
        c = (await db.execute(select(Contract).where(Contract.id == body.context_id))).scalar_one_or_none()
        if c is None or c.status.value != "completed":
            raise bad_request("contract_not_completed")
        if user.id == c.client_id:
            reviewee_id, role = c.freelancer_id, "freelancer"
        elif user.id == c.freelancer_id:
            reviewee_id, role = c.client_id, "client"
        else:
            raise forbidden("not_contract_participant")

    dup = (await db.execute(select(Review.id).where(Review.reviewer_id == user.id, Review.context == body.context, Review.context_id == body.context_id))).first()
    if dup:
        raise bad_request("already_reviewed")
    rev = Review(reviewer_id=user.id, reviewee_id=reviewee_id, context=body.context, context_id=body.context_id, rating=body.rating, comment=body.comment, reviewee_role=role)
    db.add(rev)
    await db.flush()
    # refresh the reviewee's cached average
    # buyer + client are the paying side; seller + freelancer the earning side
    same_side = next((side for side in (("buyer", "client"), ("seller", "freelancer")) if role in side), (role,))
    avg = (await db.execute(select(func.avg(Review.rating)).where(Review.reviewee_id == reviewee_id, Review.reviewee_role.in_(same_side)))).scalar_one()
    target = (await db.execute(select(User).where(User.id == reviewee_id))).scalar_one()
    if role in ("buyer", "client"):
        target.rating_as_buyer = float(avg or 0)
    else:
        target.rating_as_seller = float(avg or 0)
    target.rating_count = (await db.execute(select(func.count()).select_from(Review).where(Review.reviewee_id == reviewee_id))).scalar_one()
    contract_ref = {"contract_id": body.context_id} if body.context == ReviewContext.CONTRACT else {}
    await notify(db, reviewee_id, "review_new", rating=body.rating, **contract_ref)
    await audit(db, "review.create", user, "review", rev.id, request)
    return rev


@router.get("/reviews/mine", response_model=list[MyReviewOut], dependencies=[Depends(RateLimit(120, 60, scope="my_reviews"))])
async def my_reviews(db: DB, user: ActiveUser):
    return await reviews.written_by(db, user)


@router.get("/users/{user_id}", response_model=PublicUserOut)
async def public_profile(user_id: uuid.UUID, db: DB, viewer: CurrentUser):
    u = (await db.execute(select(User).where(User.id == user_id, User.status == AccountStatus.ACTIVE))).scalar_one_or_none()
    if u is None:
        raise not_found("user_not_found")
    return PublicUserOut(
        id=u.id, display_name=u.full_name, institution_id=u.profile.institution_id if u.profile else None, profession=u.profile.profession.value if u.profile and u.profile.profession else None,
        rating_as_seller=u.rating_as_seller, rating_as_buyer=u.rating_as_buyer, rating_count=u.rating_count, member_since=u.created_at,
    )


@router.get("/users/{user_id}/reviews", response_model=list[ReviewOut])
async def user_reviews(user_id: uuid.UUID, db: DB, viewer: CurrentUser, limit: int = Query(default=30, le=100)):
    return (await db.execute(select(Review).where(Review.reviewee_id == user_id).order_by(Review.created_at.desc()).limit(limit))).scalars().all()


# ----------------------------------------------------------------- reports
@router.post("/reports", response_model=ReportOut, status_code=201)
async def create_report(body: ReportIn, db: DB, user: CurrentUser, request: Request):
    chosen: list[uuid.UUID] = []
    if body.target_type == ReportTarget.MESSAGE:
        chosen = await chat.reportable_messages(db, body.target_id, body.message_ids, user)
    elif body.message_ids:
        raise bad_request("invalid_report")
    r = Report(reporter_id=user.id, **body.model_dump(exclude={"message_ids"}))
    db.add(r)
    await db.flush()
    if chosen:
        await chat.attach_report_messages(db, r, chosen)
    await audit(db, "report.create", user, "report", r.id, request)
    return r

