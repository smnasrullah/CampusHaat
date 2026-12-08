"""What a shop sees about itself and what it may change. Name, address, district and trade licence were checked by the
admin with the application, so they are not changed here (the shop asks the admin)."""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Shop, User
from app.models.enums import ApprovalStatus
from app.schemas.api import ShopProfileIn, ShopProfileOut


async def mine(db: AsyncSession, user: User) -> Shop:
    return (await db.execute(select(Shop).where(Shop.owner_id == user.id))).scalar_one()


def out(shop: Shop, owner: User) -> ShopProfileOut:
    # reviews are written against the seller's account (routers/social.py), so the rating is read from there
    refused = shop.approval_status in (ApprovalStatus.REJECTED, ApprovalStatus.SUSPENDED)
    return ShopProfileOut(
        name=shop.name, slug=shop.slug, description=shop.description, address=shop.address, area_id=shop.area_id,
        has_trade_license=shop.trade_license_enc is not None, approval_status=shop.approval_status.value,
        approval_reason=shop.reject_reason if refused else None, opening_hours=shop.opening_hours or None,
        accept_within_minutes=shop.accept_within_minutes, rating=owner.rating_as_seller, rating_count=owner.rating_count,
    )


async def update(db: AsyncSession, user: User, body: ShopProfileIn) -> list[str]:
    """Returns the names of what was sent (for the audit trail, no values)."""
    shop = await mine(db, user)
    sent = body.model_fields_set
    if "description" in sent:
        shop.description = (body.description or "").strip() or None
    if "opening_hours" in sent:
        hours = body.opening_hours
        shop.opening_hours = {"days": sorted(set(hours.days)), "open": hours.open, "close": hours.close} if hours else {}
    if body.accept_within_minutes is not None:
        shop.accept_within_minutes = body.accept_within_minutes
    return sorted(sent)
