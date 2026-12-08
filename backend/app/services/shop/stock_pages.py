"""What the shop's inventory pages read: stock levels, one item's history, items per category."""
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import not_found
from app.models import Category, Listing, Order, StockMovement, User
from app.models.enums import ListingStatus as S
from app.schemas.api import ShopCategoryOut, StockHistoryOut, StockLevelOut, StockLevelsOut, StockMovementOut
from app.services import stock

HISTORY_ROWS = 200
_KEPT = (S.ACTIVE, S.SOLD, S.PAUSED)  # not deleted, not taken down


async def levels(db: AsyncSession, shop: User, *, q: str | None, low: bool, page: int, page_size: int) -> StockLevelsOut:
    """Every item the shop still keeps, the nearest to running out first."""
    where = [Listing.seller_id == shop.id, Listing.status.in_(_KEPT)]
    if q and q.strip():
        where.append(Listing.title.icontains(q.strip(), autoescape=True))
    if low:
        where.append(stock.IS_LOW)
    total = (await db.execute(select(func.count()).select_from(Listing).where(*where))).scalar_one()
    nearest = Listing.quantity - func.coalesce(Listing.low_stock_at, stock.LOW_AT)
    rows = (await db.execute(select(Listing).where(*where).order_by(nearest, Listing.title, Listing.id).offset((page - 1) * page_size).limit(page_size))).scalars()
    items = [
        StockLevelOut(id=r.id, title=r.title, status=r.status.value, price=r.price, quantity=r.quantity, low_stock_at=r.low_stock_at,
                      level=stock.low_at(r), low=r.status != S.PAUSED and r.quantity <= stock.low_at(r))
        for r in rows
    ]
    return StockLevelsOut(items=items, total=total, page=page, page_size=page_size, default_level=stock.LOW_AT)


async def history(db: AsyncSession, shop: User, listing_id: uuid.UUID) -> StockHistoryOut:
    listing = (await db.execute(select(Listing).where(Listing.id == listing_id, Listing.seller_id == shop.id))).scalar_one_or_none()
    if listing is None:  # someone else's answers like one that does not exist
        raise not_found("listing_not_found")
    stmt = (select(StockMovement, Order.order_no, Order.buyer_id).outerjoin(Order, Order.id == StockMovement.order_id)
            .where(StockMovement.listing_id == listing.id).order_by(StockMovement.id.desc()).limit(HISTORY_ROWS))

    def by(actor: uuid.UUID | None, buyer: uuid.UUID | None) -> str:
        if actor is None:
            return "system"
        return "you" if actor == shop.id else ("buyer" if actor == buyer else "admin")

    items = [
        StockMovementOut(change=m.change, quantity_after=m.quantity_after, reason=m.reason, by=by(m.actor_id, buyer), order_id=m.order_id, order_no=order_no, at=m.created_at)
        for m, order_no, buyer in (await db.execute(stmt)).all()
    ]
    return StockHistoryOut(title=listing.title, quantity=listing.quantity, items=items)


async def categories(db: AsyncSession, shop: User) -> list[ShopCategoryOut]:
    """How many of the shop's items sit in each category; those without one come last."""
    stmt = (select(Listing.category_id, func.count(), func.count().filter(Listing.status == S.ACTIVE))
            .where(Listing.seller_id == shop.id, Listing.status.in_(_KEPT)).group_by(Listing.category_id))
    counts = (await db.execute(stmt)).all()
    named = {c.id: c for c in (await db.execute(select(Category).where(Category.id.in_([c for c, _, _ in counts if c])))).scalars()}
    out = [
        ShopCategoryOut(category_id=cid, name_en=named[cid].name_en if cid else None, name_bn=named[cid].name_bn if cid else None, total=total, on_sale=on_sale)
        for cid, total, on_sale in counts
    ]
    return sorted(out, key=lambda c: (c.category_id is None, -c.total, c.name_en or ""))
