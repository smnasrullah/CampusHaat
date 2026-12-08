"""A seller's own listings: the overview, and every change of status or stock.

Statuses: active (on sale), paused (hidden by the seller), sold (no stock, or the seller said so), archived (deleted by
the seller; restorable for RESTORE_FOR, then the photos go), removed (taken down by an admin: the seller can read the
reason and nothing else). Stock changes by orders stay in services/order_service.py.
"""
from __future__ import annotations

import uuid
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import kv
from app.core.errors import AppError, bad_request, conflict, not_found
from app.core.security import blind_index
from app.core.storage import get_storage
from app.models import Area, Category, Institution, Listing, ListingImage, ListingViewDay, Order, OrderItem, User, Wishlist
from app.models.base import utcnow
from app.models.enums import AccountType
from app.models.enums import ListingStatus as S
from app.services import money_rules as mr, stock
from app.services.common import notify
from app.services.listing_images import owned_listing, remove_files
from app.services.order_state import TERMINAL
from app.services.visibility import SELLER_MAY_SELL

RESTORE_FOR = timedelta(days=30)
VIEWS_PER_ADDRESS = 20  # counted views of one listing from one address in a day (a campus shares addresses)
ON_SHOW = (S.ACTIVE, S.SOLD)

_LIVE_ORDER = Order.status.notin_(list(TERMINAL))
_REQUIRED = {"title", "description", "price", "quantity", "condition", "status"}  # null means "leave it"


async def _editable(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    """The caller's own listing, row locked, and neither deleted nor taken down."""
    row = await owned_listing(db, listing_id, user, lock=True)
    if row.status in (S.ARCHIVED, S.REMOVED):
        raise bad_request("listing_unavailable")
    return row


def _pause(row: Listing) -> None:
    if row.status == S.SOLD:
        raise bad_request("listing_sold_out")
    row.status = S.PAUSED


def _resume(row: Listing) -> None:
    if row.quantity < 1:
        raise bad_request("insufficient_stock")
    row.status, row.sold_marked_at = S.ACTIVE, None


_REFERENCES = (("category_id", Category, "unknown_category"), ("institution_id", Institution, "unknown_institution"), ("area_id", Area, "unknown_area"))


async def seller_may_sell(db: AsyncSession, listing_id: uuid.UUID) -> bool:
    return (await db.execute(select(Listing.id).where(Listing.id == listing_id, SELLER_MAY_SELL))).first() is not None


async def check_references(db: AsyncSession, data: dict) -> None:
    """Ids a listing points at must exist: refused with a code, not a foreign-key error."""
    for field, model, code in _REFERENCES:
        if data.get(field) is not None and await db.get(model, data[field]) is None:
            raise bad_request(code)


def set_stock(db: AsyncSession, row: Listing, quantity: int, reason: str, actor_id: uuid.UUID) -> None:
    """The seller's new number; the status follows the stock."""
    stock.move(db, row, quantity, reason, actor_id)
    if row.quantity == 0:
        row.status = S.SOLD
    elif row.status == S.SOLD:
        _resume(row)


async def update_listing(db: AsyncSession, listing_id: uuid.UUID, user: User, changes: dict) -> Listing:
    row = await _editable(db, listing_id, user)
    await check_references(db, changes)
    changes = {k: v for k, v in changes.items() if v is not None or k not in _REQUIRED}
    status = changes.pop("status", None)
    expected = changes.pop("expected_quantity", None)
    quantity = changes.pop("quantity", None)
    # the number the seller's screen showed: if a sale (or a return) happened since, their new number is out of date
    if quantity is not None and expected is not None and expected != row.quantity:
        raise conflict("stock_changed", "The stock changed while you were editing.")
    for k, v in changes.items():
        setattr(row, k, v)
    if quantity is not None:
        set_stock(db, row, quantity, stock.EDIT, user.id)
    if status == S.PAUSED.value:
        _pause(row)
    elif status == S.ACTIVE.value:
        _resume(row)
    return row


async def pause(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    row = await _editable(db, listing_id, user)
    _pause(row)
    return row


async def resume(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    row = await _editable(db, listing_id, user)
    _resume(row)
    return row


async def mark_sold(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    """Nothing left to sell. A later cancellation returns its units but does not put the listing back on sale."""
    row = await _editable(db, listing_id, user)
    stock.move(db, row, 0, stock.SOLD, user.id)
    row.status, row.sold_marked_at = S.SOLD, utcnow()
    return row


async def archive(db: AsyncSession, listing_id: uuid.UUID, user: User) -> None:
    """"Delete": hidden everywhere, restorable for RESTORE_FOR. Refused while an order on it is still running."""
    row = await owned_listing(db, listing_id, user, lock=True)
    if row.status == S.REMOVED:
        raise bad_request("listing_unavailable")
    if row.status == S.ARCHIVED:
        return
    running = select(OrderItem.id).join(Order, Order.id == OrderItem.order_id).where(OrderItem.listing_id == row.id, _LIVE_ORDER)
    if (await db.execute(running.limit(1))).first():
        raise conflict("listing_has_open_orders")
    row.archived_from, row.status, row.archived_at = row.status.value, S.ARCHIVED, utcnow()


async def restore(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    """Back as it was before the delete (sold stock stays sold)."""
    row = await owned_listing(db, listing_id, user, lock=True)
    if row.status != S.ARCHIVED or row.archived_at is None or row.archived_at < utcnow() - RESTORE_FOR:
        raise bad_request("listing_unavailable")
    before = S(row.archived_from or S.PAUSED.value)
    row.status = S.SOLD if row.quantity < 1 else (S.PAUSED if before == S.SOLD else before)
    row.archived_at = row.archived_from = None
    return row


_NOT_COPIED = {"id", "created_at", "updated_at", "status", "rating", "rating_count", "view_count", "sold_marked_at", "archived_at", "archived_from", "removed_reason"}


async def duplicate(db: AsyncSession, listing_id: uuid.UUID, user: User) -> Listing:
    """A paused copy with its own copy of the photos, for the seller to adjust before it goes on sale."""
    row = await _editable(db, listing_id, user)
    data = {c.key: getattr(row, c.key) for c in Listing.__mapper__.column_attrs if c.key not in _NOT_COPIED and not c.key.startswith("search_")}
    data["quantity"] = max(1, row.quantity)
    copy = Listing(id=uuid.uuid4(), status=S.PAUSED, images=[], **data)
    storage, written = get_storage(), []
    try:
        for image in row.images:
            stem = f"listings/{copy.id.hex}/{uuid.uuid4().hex}"
            keys = (f"{stem}.webp", f"{stem}_t.webp")
            for source, target in zip((image.key, image.thumb_key), keys, strict=True):
                content = b"".join([chunk async for chunk in await storage.get_stream(source)])
                await storage.put(target, content, "image/webp")
                written.append(target)
            copy.images.append(ListingImage(key=keys[0], thumb_key=keys[1], position=image.position))
        db.add(copy)
        await db.flush()
        stock.opening(db, copy, user.id)
        await db.commit()
    except Exception:
        await remove_files(written)
        raise
    return copy


BULK = {"pause": pause, "resume": resume, "mark_sold": mark_sold, "delete": archive}


async def bulk(db: AsyncSession, user: User, ids: list[uuid.UUID], action: str) -> list[dict]:
    """The same action on each listing; one refusal does not stop the others. Rows are locked in id order, as orders
    lock them (order_service._locked_listings), so the two cannot deadlock; the answer keeps the order asked."""
    refused: dict[uuid.UUID, str | None] = {}
    for listing_id in sorted(set(ids)):
        try:
            async with db.begin_nested():
                await BULK[action](db, listing_id, user)
            refused[listing_id] = None
        except AppError as e:
            refused[listing_id] = e.detail["code"]
    return [{"id": i, "ok": refused[i] is None, "code": refused[i]} for i in dict.fromkeys(ids)]


async def purge_deleted(db: AsyncSession) -> int:
    """Listings deleted longer than RESTORE_FOR ago lose their photos (the row stays: orders point at it)."""
    stmt = select(Listing).where(Listing.status == S.ARCHIVED, Listing.archived_at < utcnow() - RESTORE_FOR).limit(500)
    rows = list((await db.execute(stmt)).scalars())
    keys = [k for row in rows for i in row.images for k in (i.key, i.thumb_key)]
    for row in rows:
        row.images.clear()
        row.archived_at = None
    await db.commit()
    await remove_files(keys)
    return len(rows)


# ------------------------------------------------------------------ admin
async def _locked(db: AsyncSession, listing_id: uuid.UUID) -> Listing:
    row = (await db.execute(select(Listing).where(Listing.id == listing_id).with_for_update())).scalar_one_or_none()
    if row is None:
        raise not_found("listing_not_found")
    return row


async def remove_by_admin(db: AsyncSession, listing_id: uuid.UUID, reason: str) -> None:
    row = await _locked(db, listing_id)
    row.status, row.removed_reason, row.archived_at, row.archived_from = S.REMOVED, reason, None, None
    await notify(db, row.seller_id, "listing_removed", listing_id=row.id, title=row.title)


async def restore_by_admin(db: AsyncSession, listing_id: uuid.UUID) -> None:
    row = await _locked(db, listing_id)
    if row.status != S.REMOVED:
        raise bad_request("listing_unavailable")
    row.status, row.removed_reason = (S.PAUSED if row.quantity > 0 else S.SOLD), None


# ------------------------------------------------------------------ overview
def needs_attention():
    """Something the seller should do: taken down, sold out, or on sale without a photo."""
    has_photo = select(ListingImage.id).where(ListingImage.listing_id == Listing.id).exists()
    return or_(Listing.status.in_([S.REMOVED, S.SOLD]), (Listing.status == S.ACTIVE) & ~has_photo)


SORTS = {
    "newest": (Listing.created_at.desc(),),
    "oldest": (Listing.created_at.asc(),),
    "updated": (Listing.updated_at.desc(),),
    "price_asc": (Listing.price.asc(),),
    "price_desc": (Listing.price.desc(),),
    "views": (Listing.view_count.desc(), Listing.created_at.desc()),
}
_SEARCHED = (Listing.title, Listing.author, Listing.isbn, Listing.course_code, Listing.brand)


async def overview(
    db: AsyncSession, user: User, *, status: str | None, q: str | None, sort: str, attention: bool, page: int, page_size: int, item: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
) -> dict:
    mine = Listing.seller_id == user.id
    where = [mine]
    if item is not None:  # arriving from a notification: that one, whatever its status
        where.append(Listing.id == item)
    elif status == "deleted":
        where += [Listing.status == S.ARCHIVED, Listing.archived_at >= utcnow() - RESTORE_FOR]
    else:
        where.append(Listing.status == S(status) if status else Listing.status != S.ARCHIVED)
    if q and q.strip():
        where.append(or_(*(c.icontains(q.strip(), autoescape=True) for c in _SEARCHED)))
    if attention:
        where.append(needs_attention())
    if category_id is not None:
        where.append(Listing.category_id == category_id)

    total = (await db.execute(select(func.count()).select_from(Listing).where(*where))).scalar_one()
    stmt = select(Listing).where(*where).order_by(*SORTS[sort], Listing.id).offset((page - 1) * page_size).limit(page_size)
    rows = list((await db.execute(stmt)).scalars())

    ids = [r.id for r in rows]
    per_listing = (
        select(OrderItem.listing_id, func.count(func.distinct(Order.id)), func.count(func.distinct(Order.id)).filter(_LIVE_ORDER))
        .join(Order, Order.id == OrderItem.order_id)
        .where(OrderItem.listing_id.in_(ids))
        .group_by(OrderItem.listing_id)
    )
    ordered = {lid: (all_, live) for lid, all_, live in (await db.execute(per_listing)).all()}
    wished = dict((await db.execute(select(Wishlist.listing_id, func.count()).where(Wishlist.listing_id.in_(ids)).group_by(Wishlist.listing_id))).all())

    active, value = (await db.execute(select(func.count(), func.sum(Listing.price * Listing.quantity)).where(mine, Listing.status == S.ACTIVE))).one()
    running = (await db.execute(select(func.count()).select_from(Order).where(Order.seller_id == user.id, _LIVE_ORDER))).scalar_one()
    attention_count = (await db.execute(select(func.count()).select_from(Listing).where(mine, needs_attention()))).scalar_one()
    return {
        "rows": [(r, *ordered.get(r.id, (0, 0)), wished.get(r.id, 0)) for r in rows],
        "total": total,
        "summary": {"active": active, "stock_value": mr.q(Decimal(str(value or 0))), "orders_in_progress": running, "needs_attention": attention_count},
    }


# ------------------------------------------------------------------ views
async def record_view(db: AsyncSession, listing_id: uuid.UUID, viewer: User | None, address: str, browser: str) -> None:
    """Counts a visit once per visitor per day. Silent about everything it does not count."""
    row = (await db.execute(select(Listing.seller_id).where(Listing.id == listing_id, Listing.status.in_(ON_SHOW), SELLER_MAY_SELL))).first()
    if row is None or (viewer is not None and (viewer.id == row.seller_id or viewer.account_type == AccountType.ADMIN)):
        return
    day = utcnow().date()
    who = f"user:{viewer.id}" if viewer else f"guest:{address}:{browser[:200]}"
    visitor = blind_index(f"view|{day}|{listing_id}|{who}")
    seen = select(ListingViewDay.id).where(ListingViewDay.listing_id == listing_id, ListingViewDay.day == day, ListingViewDay.visitor == visitor)
    if (await db.execute(seen)).first():
        return
    # the browser name is the client's to choose: cap what one address can add
    allowed, _ = await kv.get_kv().hit(f"view:{blind_index(f'{day}|{listing_id}|{address}')}", VIEWS_PER_ADDRESS, 86400)
    if not allowed:
        return
    try:
        async with db.begin_nested():
            db.add(ListingViewDay(listing_id=listing_id, day=day, visitor=visitor))
    except IntegrityError:  # two tabs at once
        return
    # updated_at is when the seller changed something, not when others looked
    await db.execute(update(Listing).where(Listing.id == listing_id).values(view_count=Listing.view_count + 1, updated_at=Listing.updated_at))


async def purge_views(db: AsyncSession) -> int:
    done = await db.execute(delete(ListingViewDay).where(ListingViewDay.day < utcnow().date() - timedelta(days=1)))
    await db.commit()
    return done.rowcount or 0
