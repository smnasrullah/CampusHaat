import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile
from sqlalchemy import select

from app.api import guest
from app.core.deps import DB, ActiveUser, OptionalUser, SellerUser, audit
from app.core.errors import bad_request, not_found
from app.core.ratelimit import RateLimit
from app.models import Listing, Shop
from app.models.enums import AccountType, Condition, ListingKind, ListingStatus
from app.schemas.api import CategoryOut, ImageOrderIn, ListingCardOut, ListingImageOut, ListingIn, ListingOut, ListingUpdate, NameOut
from app.services import listing_images, places, public_view, search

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


@router.get("/{listing_id}", response_model=None)  # ListingOut for members, ListingPublicDetailOut for guests
async def get_listing(listing_id: uuid.UUID, db: DB, request: Request, viewer: OptionalUser):
    if viewer is None:
        await guest.limit(request, "public-listing", GUEST_PER_MINUTE)
        return await public_view.listing_detail(db, listing_id)
    row = (await db.execute(select(Listing).where(Listing.id == listing_id, Listing.status != ListingStatus.REMOVED))).scalar_one_or_none()
    if row is None:
        raise not_found("listing_not_found")
    return ListingOut.model_validate(row)


@router.post("", response_model=ListingOut, status_code=201)
async def create_listing(body: ListingIn, db: DB, user: SellerUser, request: Request):
    """A user account sells as a person; an approved shop account sells under its shop."""
    shop_id = None
    if user.account_type == AccountType.SHOP:
        shop_id = (await db.execute(select(Shop.id).where(Shop.owner_id == user.id))).scalar_one()
    data = body.model_dump()
    if data.get("institution_id") is None and user.profile:
        data["institution_id"] = user.profile.institution_id  # default: my own university
    listing = Listing(seller_id=user.id, shop_id=shop_id, images=[], **data)
    db.add(listing)
    await db.flush()
    await audit(db, "listing.create", user, "listing", listing.id, request)
    await db.commit()  # the client uploads photos right away, so the row must be visible before we answer
    return listing


@router.patch("/{listing_id}", response_model=ListingOut)
async def update_listing(listing_id: uuid.UUID, body: ListingUpdate, db: DB, user: SellerUser):
    row = await listing_images.owned_listing(db, listing_id, user)
    if row.status == ListingStatus.REMOVED:  # taken down by the platform: the seller cannot bring it back
        raise bad_request("listing_unavailable")
    for k, v in body.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(row, k, ListingStatus(v) if k == "status" else v)
    return row


@router.delete("/{listing_id}", status_code=204)
async def archive_listing(listing_id: uuid.UUID, db: DB, user: ActiveUser):
    await listing_images.archive_listing(db, listing_id, user)


# ------------------------------------------------------------ photos
@router.post("/{listing_id}/images", response_model=ListingImageOut, status_code=201, dependencies=[Depends(RateLimit(60, 60, scope="listing_image"))])
async def upload_image(listing_id: uuid.UUID, db: DB, user: SellerUser, file: UploadFile = File(...)):
    return await listing_images.add_image(db, listing_id, user, file)


@router.patch("/{listing_id}/images/order", response_model=list[ListingImageOut])
async def reorder_images(listing_id: uuid.UUID, body: ImageOrderIn, db: DB, user: ActiveUser):
    return await listing_images.reorder_images(db, listing_id, user, body.image_ids)


@router.delete("/{listing_id}/images/{image_id}", status_code=204)
async def delete_image(listing_id: uuid.UUID, image_id: uuid.UUID, db: DB, user: ActiveUser):
    await listing_images.delete_image(db, listing_id, user, image_id)
