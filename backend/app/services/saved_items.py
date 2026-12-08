"""A user's wishlist and cart. Every query is scoped to the signed-in user; entries are addressed by listing id only,
so there is no id of someone else's row to guess.

The cart reserves nothing: stock and price are checked again when the order is placed (services/order_service.py).
"""
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import bad_request, not_found
from app.models import CartItem, Listing, User, Wishlist
from app.models.enums import ListingStatus
from app.services.visibility import SELLER_MAY_SELL

MAX_WISHLIST = 200
MAX_CART = 50

# a deleted or taken-down listing disappears from both lists; sold-out or paused ones stay so the user can see why
_VISIBLE = Listing.status.notin_([ListingStatus.REMOVED, ListingStatus.ARCHIVED]) & SELLER_MAY_SELL


async def _listing(db: AsyncSession, listing_id: uuid.UUID) -> Listing:
    row = (await db.execute(select(Listing).where(Listing.id == listing_id, _VISIBLE))).scalar_one_or_none()
    if row is None:
        raise not_found("listing_not_found")
    return row


async def _entry(db: AsyncSession, model, user: User, listing_id: uuid.UUID):
    return (await db.execute(select(model).where(model.user_id == user.id, model.listing_id == listing_id))).scalar_one_or_none()


async def _insert(db: AsyncSession, model, user: User, limit: int, full_code: str, **values) -> None:
    count = (await db.execute(select(func.count()).select_from(model).where(model.user_id == user.id))).scalar_one()
    if count >= limit:
        raise bad_request(full_code)
    try:
        async with db.begin_nested():  # two taps at once: the second insert hits the unique key and is a no-op
            db.add(model(user_id=user.id, **values))
    except IntegrityError:
        pass


async def wishlist(db: AsyncSession, user: User) -> list[Listing]:
    stmt = select(Listing).join(Wishlist, Wishlist.listing_id == Listing.id).where(Wishlist.user_id == user.id, _VISIBLE)
    return list((await db.execute(stmt.order_by(Wishlist.created_at.desc()))).scalars())


async def add_to_wishlist(db: AsyncSession, user: User, listing_id: uuid.UUID) -> None:
    await _listing(db, listing_id)
    if await _entry(db, Wishlist, user, listing_id) is None:
        await _insert(db, Wishlist, user, MAX_WISHLIST, "wishlist_full", listing_id=listing_id)


async def remove_from_wishlist(db: AsyncSession, user: User, listing_id: uuid.UUID) -> None:
    await db.execute(delete(Wishlist).where(Wishlist.user_id == user.id, Wishlist.listing_id == listing_id))


async def cart(db: AsyncSession, user: User) -> list[tuple[CartItem, Listing]]:
    stmt = select(CartItem, Listing).join(Listing, CartItem.listing_id == Listing.id).where(CartItem.user_id == user.id, _VISIBLE)
    return [(c, li) for c, li in (await db.execute(stmt.order_by(CartItem.created_at.desc()))).all()]


async def set_cart_quantity(db: AsyncSession, user: User, listing_id: uuid.UUID, quantity: int) -> None:
    listing = await _listing(db, listing_id)
    if listing.seller_id == user.id:
        raise bad_request("cannot_buy_own_listing")
    if listing.status != ListingStatus.ACTIVE:
        raise bad_request("listing_unavailable")
    if quantity > listing.quantity:
        raise bad_request("insufficient_stock")
    entry = await _entry(db, CartItem, user, listing_id)
    if entry is None:
        await _insert(db, CartItem, user, MAX_CART, "cart_full", listing_id=listing_id, quantity=quantity)
    else:
        entry.quantity = quantity


async def remove_from_cart(db: AsyncSession, user: User, listing_id: uuid.UUID) -> None:
    await db.execute(delete(CartItem).where(CartItem.user_id == user.id, CartItem.listing_id == listing_id))
