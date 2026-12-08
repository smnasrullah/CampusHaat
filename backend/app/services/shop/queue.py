"""The shop's counter: which orders are open, which are finished, and the proof asked for at pickup."""
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import forbidden
from app.models import Order, Shop, User
from app.models.enums import ApprovalStatus
from app.schemas.api import DeliveredIn, ShopHistoryOut, ShopOrderOut, ShopQueueOut
from app.services import courier, order_state
from app.services.public_view import first_name

OPEN_LIMIT = 1000  # a safety net, far above what a campus shop has open at once

_REFUSED = {ApprovalStatus.PENDING: "application_pending", ApprovalStatus.REJECTED: "application_rejected", ApprovalStatus.SUSPENDED: "application_suspended"}


async def require_may_accept(db: AsyncSession, order: Order) -> None:
    """A shop the admin has stopped takes on nothing new. What it already accepted it may still finish."""
    if order.shop_id is None:
        return
    status = (await db.execute(select(Shop.approval_status).where(Shop.id == order.shop_id))).scalar_one()
    if status != ApprovalStatus.APPROVED:
        raise forbidden(_REFUSED[status])


async def handover_note(order: Order, actor: str, body: DeliveredIn | None) -> str | None:
    """A shop handing over a pickup needs the buyer's code, or says why there is none. The buyer's own confirmation
    and a student seller need neither."""
    if actor != order_state.SELLER or order.shop_id is None:
        return None
    # refuse a wrong step first, so it does not use up one of the code tries
    order_state.check_transition(order.status, order_state.S.COMPLETED, actor, order.fulfillment)
    return await courier.handoff_note(order, body)


async def _out(db: AsyncSession, orders: list[Order]) -> list[ShopOrderOut]:
    rows = await db.execute(select(User.id, User.full_name).where(User.id.in_({o.buyer_id for o in orders})))
    names = {uid: first_name(full) for uid, full in rows.all()}
    out = []
    for o in orders:
        row = ShopOrderOut.model_validate(o)
        row.buyer_first_name = names.get(o.buyer_id, "")
        out.append(row)
    return out


async def open_orders(db: AsyncSession, shop: User) -> ShopQueueOut:
    """Every order still waiting on someone, oldest first."""
    stmt = select(Order).where(Order.seller_id == shop.id, Order.status.notin_(list(order_state.TERMINAL))).order_by(Order.created_at, Order.id).limit(OPEN_LIMIT)
    orders = list((await db.execute(stmt)).scalars())
    minutes = (await db.execute(select(Shop.accept_within_minutes).where(Shop.owner_id == shop.id))).scalar_one()
    return ShopQueueOut(orders=await _out(db, orders), accept_within_minutes=minutes)


async def history(db: AsyncSession, shop: User, page: int, page_size: int) -> ShopHistoryOut:
    where = (Order.seller_id == shop.id, Order.status.in_(list(order_state.TERMINAL)))
    total = (await db.execute(select(func.count()).select_from(Order).where(*where))).scalar_one()
    stmt = select(Order).where(*where).order_by(Order.created_at.desc(), Order.id).offset((page - 1) * page_size).limit(page_size)
    return ShopHistoryOut(items=await _out(db, list((await db.execute(stmt)).scalars())), total=total, page=page, page_size=page_size)
