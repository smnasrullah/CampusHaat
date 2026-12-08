"""The shop's page anyone can open. Only an approved shop has one; the answer is the strict ShopPublicOut: no address,
licence or owner, and contact details typed into the description are removed."""
import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import not_found
from app.models import Listing, Shop, User
from app.models.enums import AccountStatus, ApprovalStatus, ListingStatus
from app.schemas.public import ShopPublicOut
from app.services import places, public_view

PAGE_SIZE = 24


async def page(db: AsyncSession, key: str, number: int) -> ShopPublicOut:
    """`key`: the shop's slug (its address), or the shop id a listing carries."""
    try:
        match = or_(Shop.slug == key, Shop.id == uuid.UUID(key))
    except ValueError:
        match = Shop.slug == key
    stmt = (select(Shop, User).join(User, User.id == Shop.owner_id)
            .where(match, Shop.approval_status == ApprovalStatus.APPROVED, User.status == AccountStatus.ACTIVE))
    found = (await db.execute(stmt)).first()
    if found is None:
        raise not_found("shop_not_found")
    shop, owner = found
    on_sale = (Listing.seller_id == owner.id, Listing.status == ListingStatus.ACTIVE, Listing.quantity > 0)
    total = (await db.execute(select(func.count()).select_from(Listing).where(*on_sale))).scalar_one()
    rows = (await db.execute(select(Listing).where(*on_sale).order_by(Listing.created_at.desc(), Listing.id)
                             .offset((number - 1) * PAGE_SIZE).limit(PAGE_SIZE))).scalars()
    district = (await places.district_names(db, [shop.area_id])).get(shop.area_id)
    return ShopPublicOut(
        slug=shop.slug, name=public_view.scrub(shop.name), district=district, description=public_view.scrub(shop.description),
        opening_hours=shop.opening_hours or None, rating=owner.rating_as_seller, rating_count=owner.rating_count,
        items=await public_view.listing_cards(db, rows), total=total, page=number, page_size=PAGE_SIZE,
    )
