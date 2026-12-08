import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile
from sqlalchemy import select

from app.api import guest
from app.core.deps import DB, ActiveUser, OptionalUser, SellerUser, audit
from app.core.errors import not_found
from app.core.net import rate_key_ip
from app.core.ratelimit import RateLimit, check_limit
from app.models import Listing, Shop
from app.models.enums import AccountType, Condition, ListingKind, ListingStatus
from app.schemas.api import (
    CategoryOut,
    ImageOrderIn,
    ListingBulkIn,
    ListingBulkOut,
    ListingCardOut,
    ListingImageOut,
    ListingIn,
    ListingOut,
    ListingUpdate,
    MyListingOut,
    MyListingsOut,
    NameOut,
)
from app.services import listing_images, listings, places, public_view, search, stock

router = APIRouter(prefix="/listings", tags=["listings"])
# generous: a whole campus can sit behind one address
GUEST_PER_MINUTE = 240


async def _cards(db: DB, rows: list[Listing]) -> list[ListingCardOut]:
    universities = await places.institution_names(db, (r.institution_id for r in rows))
    districts = await places.district_names(db, (r.area_id for r in rows))
    cards = []
    for r in rows:
        university, district = universities.get(r.institution_id), districts.get(r.area_id)
        named = {"institution": NameOut(**university) if university else None, "district": NameOut(**district) if district else None}
        cards.append(ListingCardOut.model_validate(r).model_copy(update=named))
    return cards


@router.get("")
async def search_listings(
    db: DB,
    request: Request,
    response: Response,
    viewer: OptionalUser,
    q: str | None = Query(default=None, max_length=100),
    kind: ListingKind | None = None,
    condition: Condition | None = None,
    new_or_used: str | None = Query(default=None, pattern="^(new|used)$"),
    category_id: uuid.UUID | None = None,
    institution_id: uuid.UUID | None = None,
    area_id: uuid.UUID | None = None,
    seller_id: uuid.UUID | None = None,
    min_price: Decimal | None = Query(default=None, ge=0),
    max_price: Decimal | None = Query(default=None, ge=0),
    sort: str | None = Query(default=None, pattern="^(relevance|newest|price_asc|price_desc|rating)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=100),
):
    filters = search.ListingFilters(
        q=q, kind=kind, condition=condition, new_or_used=new_or_used, category_id=category_id, institution_id=institution_id,
        area_id=area_id, seller_id=seller_id, min_price=min_price, max_price=max_price, sort=sort,
    )
    if viewer is None:
        await guest.limit(request, "public-listings", GUEST_PER_MINUTE)
        page_size = min(page_size, public_view.PAGE_SIZE)
        public_view.check_depth(page, page_size)
    rows, total = await search.search_listings(db, filters, page, page_size)
    if viewer is None:
        guest.cache_briefly(response)
        items = await public_view.listing_cards(db, rows)
    else:
        items = await _cards(db, rows)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/by-category", response_model=None)  # CategorySectionOut, with ListingPublicOut items for guests
async def listings_by_category(
    db: DB,
    request: Request,
    response: Response,
    viewer: OptionalUser,
    per_category: int = Query(default=8, ge=1, le=24),
    new_or_used: str | None = Query(default=None, pattern="^(new|used)$"),
    institution_id: uuid.UUID | None = None,
    area_id: uuid.UUID | None = None,
):
    """The home page: listings grouped under every category (and parent category) that has some."""
    if viewer is None:
        await guest.limit(request, "public-listings", GUEST_PER_MINUTE)
    filters = search.ListingFilters(new_or_used=new_or_used, institution_id=institution_id, area_id=area_id)
    sections = await search.listings_by_category(db, filters, per_category)
    # a listing appears under its category and under the parent: build each card once
    unique = list({r.id: r for _, _, rows in sections for r in rows}.values())
    if viewer is None:
        guest.cache_briefly(response)
        cards = {c.id: c for c in await public_view.listing_cards(db, unique)}
    else:
        cards = {c.id: c for c in await _cards(db, unique)}
    out = [{"category": CategoryOut.model_validate(category), "total": total, "items": [cards[r.id] for r in rows]} for category, total, rows in sections]
    return out


NEW_LISTINGS_PER_HOUR = 30


async def _new_listings(user: SellerUser) -> None:
    """New listings and copies, per account (photos are stored for each): an IP limit alone does not stop one account."""
    await check_limit("listing_new", str(user.id), NEW_LISTINGS_PER_HOUR, 3600)


@router.get("/mine", response_model=MyListingsOut, dependencies=[Depends(RateLimit(120, 60, scope="my_listings"))])
async def my_listings(
    db: DB,
    user: SellerUser,
    status: str | None = Query(default=None, pattern="^(active|paused|sold|removed|deleted)$"),
    q: str | None = Query(default=None, max_length=100),
    sort: str = Query(default="newest", pattern="^(newest|oldest|updated|price_asc|price_desc|views)$"),
    attention: bool = False,
    item: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=100),
):
    found = await listings.overview(db, user, status=status, q=q, sort=sort, attention=attention, page=page, page_size=page_size, item=item, category_id=category_id)
    items = [
        MyListingOut(
            **dict(ListingOut.model_validate(row)), updated_at=row.updated_at, view_count=row.view_count, removed_reason=row.removed_reason,
            archived_at=row.archived_at, low_stock_at=row.low_stock_at, orders_count=orders, open_orders=live, wishlist_count=wished,
        )
        for row, orders, live, wished in found["rows"]
    ]
    return MyListingsOut(items=items, total=found["total"], page=page, page_size=page_size, summary=found["summary"])


@router.post("/bulk", response_model=ListingBulkOut, dependencies=[Depends(RateLimit(20, 60, scope="listing_bulk"))])
async def bulk_listings(body: ListingBulkIn, db: DB, user: SellerUser, request: Request):
    results = await listings.bulk(db, user, body.ids, body.action)
    await audit(db, f"listing.bulk_{body.action}", user, "listing", None, request, done=sum(r["ok"] for r in results))
    return {"results": results}


@router.get("/{listing_id}", response_model=None)  # ListingOut for members, ListingPublicDetailOut for guests
async def get_listing(listing_id: uuid.UUID, db: DB, request: Request, viewer: OptionalUser):
    if viewer is None:
        await guest.limit(request, "public-listing", GUEST_PER_MINUTE)
        return await public_view.listing_detail(db, listing_id)
    row = (await db.execute(select(Listing).where(Listing.id == listing_id))).scalar_one_or_none()
    # taken-down listings are gone for everyone; a paused or deleted one is still its seller's to look at
    if row is None or (row.status not in listings.ON_SHOW and not (row.status in (ListingStatus.PAUSED, ListingStatus.ARCHIVED) and row.seller_id == viewer.id)):
        raise not_found("listing_not_found")
    # a stopped shop's items are gone for everyone but the shop itself and the admin
    if row.seller_id != viewer.id and viewer.account_type != AccountType.ADMIN and not await listings.seller_may_sell(db, row.id):
        raise not_found("listing_not_found")
    return ListingOut.model_validate(row)


@router.post("/{listing_id}/view", status_code=204, dependencies=[Depends(RateLimit(120, 60, scope="listing_view"))])
async def view_listing(listing_id: uuid.UUID, db: DB, request: Request, viewer: OptionalUser):
    await listings.record_view(db, listing_id, viewer, rate_key_ip(request), request.headers.get("user-agent", ""))


@router.post("", response_model=ListingOut, status_code=201, dependencies=[Depends(_new_listings)])
async def create_listing(body: ListingIn, db: DB, user: SellerUser, request: Request):
    """A user account sells as a person; an approved shop account sells under its shop."""
    shop_id = None
    if user.account_type == AccountType.SHOP:
        shop_id = (await db.execute(select(Shop.id).where(Shop.owner_id == user.id))).scalar_one()
    data = body.model_dump()
    await listings.check_references(db, data)
    if data.get("institution_id") is None and user.profile:
        data["institution_id"] = user.profile.institution_id  # default: my own university
    listing = Listing(seller_id=user.id, shop_id=shop_id, images=[], **data)
    db.add(listing)
    await db.flush()
    stock.opening(db, listing, user.id)
    await audit(db, "listing.create", user, "listing", listing.id, request)
    await db.commit()  # the client uploads photos right away, so the row must be visible before we answer
    return listing


_CHANGES = Depends(RateLimit(60, 60, scope="listing_change"))


@router.patch("/{listing_id}", response_model=ListingOut, dependencies=[_CHANGES])
async def update_listing(listing_id: uuid.UUID, body: ListingUpdate, db: DB, user: SellerUser, request: Request):
    row = await listings.update_listing(db, listing_id, user, body.model_dump(exclude_unset=True))
    await audit(db, "listing.update", user, "listing", listing_id, request)
    return row


@router.delete("/{listing_id}", status_code=204, dependencies=[_CHANGES])
async def delete_listing(listing_id: uuid.UUID, db: DB, user: SellerUser, request: Request):
    await listings.archive(db, listing_id, user)
    await audit(db, "listing.delete", user, "listing", listing_id, request)


@router.post("/{listing_id}/pause", response_model=ListingOut, dependencies=[_CHANGES])
async def pause_listing(listing_id: uuid.UUID, db: DB, user: SellerUser, request: Request):
    row = await listings.pause(db, listing_id, user)
    await audit(db, "listing.pause", user, "listing", listing_id, request)
    return row


@router.post("/{listing_id}/resume", response_model=ListingOut, dependencies=[_CHANGES])
async def resume_listing(listing_id: uuid.UUID, db: DB, user: SellerUser, request: Request):
    row = await listings.resume(db, listing_id, user)
    await audit(db, "listing.resume", user, "listing", listing_id, request)
    return row


@router.post("/{listing_id}/mark-sold", response_model=ListingOut, dependencies=[_CHANGES])
async def mark_listing_sold(listing_id: uuid.UUID, db: DB, user: SellerUser, request: Request):
    row = await listings.mark_sold(db, listing_id, user)
    await audit(db, "listing.mark_sold", user, "listing", listing_id, request)
    return row


@router.post("/{listing_id}/restore", response_model=ListingOut, dependencies=[_CHANGES])
async def restore_listing(listing_id: uuid.UUID, db: DB, user: SellerUser, request: Request):
    row = await listings.restore(db, listing_id, user)
    await audit(db, "listing.restore", user, "listing", listing_id, request)
    return row


@router.post("/{listing_id}/duplicate", response_model=ListingOut, status_code=201, dependencies=[Depends(RateLimit(20, 600, scope="listing_duplicate")), Depends(_new_listings)])
async def duplicate_listing(listing_id: uuid.UUID, db: DB, user: SellerUser, request: Request):
    row = await listings.duplicate(db, listing_id, user)
    await audit(db, "listing.duplicate", user, "listing", row.id, request)
    return row


# ------------------------------------------------------------ photos
@router.post("/{listing_id}/images", response_model=ListingImageOut, status_code=201, dependencies=[Depends(RateLimit(60, 60, scope="listing_image"))])
async def upload_image(listing_id: uuid.UUID, db: DB, user: SellerUser, file: UploadFile = File(...)):
    return await listing_images.add_image(db, listing_id, user, file)


@router.patch("/{listing_id}/images/order", response_model=list[ListingImageOut], dependencies=[_CHANGES])
async def reorder_images(listing_id: uuid.UUID, body: ImageOrderIn, db: DB, user: ActiveUser):
    return await listing_images.reorder_images(db, listing_id, user, body.image_ids)


@router.delete("/{listing_id}/images/{image_id}", status_code=204, dependencies=[_CHANGES])
async def delete_image(listing_id: uuid.UUID, image_id: uuid.UUID, db: DB, user: ActiveUser):
    await listing_images.delete_image(db, listing_id, user, image_id)
