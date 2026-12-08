"""Listing photos: ownership, the 6-photo limit, ordering and file cleanup.

Files are written before the DB commit (and removed if it fails); they are deleted only after a successful commit,
so a row never points at a missing file.
"""
import logging
import uuid

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.errors import bad_request, forbidden, not_found
from app.core.images import read_image_upload, reencode
from app.core.storage import get_storage
from app.models import Listing, ListingImage, User
from app.models.enums import ListingStatus

MAX_IMAGES = 6
log = logging.getLogger("campushaat")


async def owned_listing(db: AsyncSession, listing_id: uuid.UUID, user: User, lock: bool = False) -> Listing:
    stmt = select(Listing).where(Listing.id == listing_id)
    if lock:  # serialises concurrent photo changes on PostgreSQL (ignored by SQLite)
        stmt = stmt.with_for_update()
    row = (await db.execute(stmt)).scalar_one_or_none()
    if row is None:
        raise not_found("listing_not_found")
    if row.seller_id != user.id:
        # someone else's hidden listing answers like one that does not exist (no probing for ids)
        if row.status not in (ListingStatus.ACTIVE, ListingStatus.SOLD):
            raise not_found("listing_not_found")
        raise forbidden("not_your_listing")
    return row


async def changeable_photos(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    """Photos change only while the listing is the seller's to change: an admin's takedown keeps its evidence, and a
    deleted listing keeps the photos it would be restored with."""
    listing = await owned_listing(db, listing_id, user, lock=True)
    if listing.status in (ListingStatus.ARCHIVED, ListingStatus.REMOVED):
        raise bad_request("listing_unavailable")
    return listing


async def _images(db: AsyncSession, listing_id: uuid.UUID) -> list[ListingImage]:
    stmt = select(ListingImage).where(ListingImage.listing_id == listing_id).order_by(ListingImage.position)
    return list((await db.execute(stmt)).scalars())


async def remove_files(keys: list[str]) -> None:
    storage = get_storage()
    for key in keys:
        try:
            await storage.delete(key)
        except Exception:  # an orphan file must not fail the request
            log.exception("could not delete stored file %s", key)


async def add_image(db: AsyncSession, listing_id: uuid.UUID, user: User, upload: UploadFile) -> ListingImage:
    await owned_listing(db, listing_id, user)  # reject outsiders before doing any image work
    data, _ = await read_image_upload(upload)
    encoded = await run_in_threadpool(reencode, data)

    await changeable_photos(db, listing_id, user)
    existing = await _images(db, listing_id)
    if len(existing) >= MAX_IMAGES:
        raise bad_request("too_many_images", f"Max {MAX_IMAGES} photos")

    stem = f"listings/{listing_id.hex}/{uuid.uuid4().hex}"  # never derived from the uploaded name
    image = ListingImage(listing_id=listing_id, key=f"{stem}.webp", thumb_key=f"{stem}_t.webp", position=len(existing))
    storage = get_storage()
    try:
        await storage.put(image.key, encoded.full, "image/webp")
        await storage.put(image.thumb_key, encoded.thumb, "image/webp")
        db.add(image)
        await db.commit()
    except Exception:
        await remove_files([image.key, image.thumb_key])
        raise
    return image


async def delete_image(db: AsyncSession, listing_id: uuid.UUID, user: User, image_id: uuid.UUID) -> None:
    await changeable_photos(db, listing_id, user)
    images = await _images(db, listing_id)
    target = next((i for i in images if i.id == image_id), None)  # an id from another listing is "not found"
    if target is None:
        raise not_found("image_not_found")
    await db.delete(target)
    for position, image in enumerate(i for i in images if i is not target):
        image.position = position
    await db.commit()
    await remove_files([target.key, target.thumb_key])


async def reorder_images(db: AsyncSession, listing_id: uuid.UUID, user: User, image_ids: list[uuid.UUID]) -> list[ListingImage]:
    await changeable_photos(db, listing_id, user)
    by_id = {i.id: i for i in await _images(db, listing_id)}
    if len(image_ids) != len(by_id) or set(image_ids) != set(by_id):
        raise bad_request("invalid_image_order", "Send every photo id of this listing exactly once")
    for position, image_id in enumerate(image_ids):
        by_id[image_id].position = position
    await db.commit()
    return [by_id[i] for i in image_ids]
