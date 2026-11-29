import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from sqlalchemy import select

from app.core.deps import DB, ActiveUser, audit
from app.core.errors import bad_request, not_found
from app.core.ratelimit import RateLimit
from app.models import Listing, Shop
from app.models.enums import Condition, ListingKind, ListingStatus, Role, RoleStatus
from app.schemas.api import CategorySectionOut, ImageOrderIn, ListingCardOut, ListingImageOut, ListingIn, ListingOut, ListingUpdate, NameOut
from app.services import listing_images, places, search

router = APIRouter(prefix="/listings", tags=["listings"])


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
    rows, total = await search.search_listings(db, filters, page, page_size)
    return {"items": await _cards(db, rows), "total": total, "page": page, "page_size": page_size}


@router.get("/by-category", response_model=list[CategorySectionOut])
async def listings_by_category(
    db: DB,
    per_category: int = Query(default=8, ge=1, le=24),
    new_or_used: str | None = Query(default=None, pattern="^(new|used)$"),
    institution_id: uuid.UUID | None = None,
    area_id: uuid.UUID | None = None,
):
    """The home page: listings grouped under every category (and parent category) that has some."""
    filters = search.ListingFilters(new_or_used=new_or_used, institution_id=institution_id, area_id=area_id)
    sections = await search.listings_by_category(db, filters, per_category)
    # a listing appears under its category and under the parent: build each card once
    cards = {c.id: c for c in await _cards(db, list({r.id: r for _, _, rows in sections for r in rows}.values()))}
    return [{"category": category, "total": total, "items": [cards[r.id] for r in rows]} for category, total, rows in sections]


@router.get("/{listing_id}", response_model=ListingOut)
async def get_listing(listing_id: uuid.UUID, db: DB):
    row = (await db.execute(select(Listing).where(Listing.id == listing_id, Listing.status != ListingStatus.REMOVED))).scalar_one_or_none()
    if row is None:
        raise not_found("listing_not_found")
    return row


@router.post("", response_model=ListingOut, status_code=201)
async def create_listing(body: ListingIn, db: DB, user: ActiveUser, request: Request):
    shop_id = None
    shop = (await db.execute(select(Shop).where(Shop.owner_id == user.id))).scalar_one_or_none()
    if shop and any(r.role == Role.SHOP and r.status == RoleStatus.APPROVED for r in user.roles):
        shop_id = shop.id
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
async def update_listing(listing_id: uuid.UUID, body: ListingUpdate, db: DB, user: ActiveUser):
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
async def upload_image(listing_id: uuid.UUID, db: DB, user: ActiveUser, file: UploadFile = File(...)):
    return await listing_images.add_image(db, listing_id, user, file)


@router.patch("/{listing_id}/images/order", response_model=list[ListingImageOut])
async def reorder_images(listing_id: uuid.UUID, body: ImageOrderIn, db: DB, user: ActiveUser):
    return await listing_images.reorder_images(db, listing_id, user, body.image_ids)


@router.delete("/{listing_id}/images/{image_id}", status_code=204)
async def delete_image(listing_id: uuid.UUID, image_id: uuid.UUID, db: DB, user: ActiveUser):
    await listing_images.delete_image(db, listing_id, user, image_id)
