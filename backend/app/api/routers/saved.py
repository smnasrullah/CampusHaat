"""Wishlist and cart of a student / teacher account, the type that buys (HTTP only; rules in services/saved_items.py)."""
import uuid

from fastapi import APIRouter

from app.core.deps import DB, MemberUser
from app.schemas.api import CartLineOut, CartQuantityIn, ListingOut
from app.services import saved_items

router = APIRouter(tags=["wishlist and cart"])


@router.get("/wishlist", response_model=list[ListingOut])
async def get_wishlist(db: DB, user: MemberUser):
    return await saved_items.wishlist(db, user)


@router.put("/wishlist/{listing_id}", status_code=204)
async def add_wishlist(listing_id: uuid.UUID, db: DB, user: MemberUser):
    await saved_items.add_to_wishlist(db, user, listing_id)


@router.delete("/wishlist/{listing_id}", status_code=204)
async def delete_wishlist(listing_id: uuid.UUID, db: DB, user: MemberUser):
    await saved_items.remove_from_wishlist(db, user, listing_id)


@router.get("/cart", response_model=list[CartLineOut])
async def get_cart(db: DB, user: MemberUser):
    return [{"quantity": c.quantity, "listing": li} for c, li in await saved_items.cart(db, user)]


@router.put("/cart/{listing_id}", status_code=204)
async def put_cart(listing_id: uuid.UUID, body: CartQuantityIn, db: DB, user: MemberUser):
    await saved_items.set_cart_quantity(db, user, listing_id, body.quantity)


@router.delete("/cart/{listing_id}", status_code=204)
async def delete_cart(listing_id: uuid.UUID, db: DB, user: MemberUser):
    await saved_items.remove_from_cart(db, user, listing_id)
