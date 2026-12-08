"""The one place a listing's quantity changes, so that every change is written down (who, when, why, which order).

Callers hold the listing's row lock (order_service._locked_listings, listing_images.owned_listing(lock=True)).
"""
from __future__ import annotations

import uuid

from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Listing, StockMovement
from app.models.enums import ListingStatus
from app.services.notifications import notify

LOW_AT = 3  # "running low" when the shop set no level of its own

CREATED, ORDER, RESTOCK, EDIT, IMPORT, SOLD = "created", "order", "restock", "edit", "import", "sold"
# on sale (or sold out) and at its level or below
IS_LOW = Listing.status.in_([ListingStatus.ACTIVE, ListingStatus.SOLD]) & (Listing.quantity <= func.coalesce(Listing.low_stock_at, LOW_AT))


def low_at(listing: Listing) -> int:
    return LOW_AT if listing.low_stock_at is None else listing.low_stock_at


def opening(db: AsyncSession, listing: Listing, actor_id: uuid.UUID | None, reason: str = CREATED) -> None:
    """The first line of a new listing's history (the listing is already in the session, with its id)."""
    db.add(StockMovement(listing_id=listing.id, change=listing.quantity, quantity_after=listing.quantity, reason=reason, actor_id=actor_id))


def move(db: AsyncSession, listing: Listing, quantity: int, reason: str, actor_id: uuid.UUID | None, order_id: uuid.UUID | None = None) -> None:
    change = quantity - listing.quantity
    if change == 0:
        return
    listing.quantity = quantity
    db.add(StockMovement(listing_id=listing.id, change=change, quantity_after=quantity, reason=reason, actor_id=actor_id, order_id=order_id))


async def warn_if_low(db: AsyncSession, listing: Listing, before: int) -> None:
    """Tell a shop when a sale takes an item to its level or below. Once: while it stays low, nothing more is said."""
    if listing.shop_id is not None and before > low_at(listing) >= listing.quantity:
        await notify(db, listing.seller_id, "low_stock", listing_id=listing.id, title=listing.title, quantity=listing.quantity)
