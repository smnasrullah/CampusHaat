"""A shop's numbers over a period, in Bangladesh days. Sales are the item value of completed orders; customers are a
first name and a count, nothing that identifies them."""
from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import csvsafe
from app.models import Order, OrderEvent, OrderItem, User
from app.models.base import utcnow
from app.models.enums import Fulfillment
from app.models.enums import OrderStatus as S
from app.schemas.api import CustomerOut, CustomersOut, SalesPointOut, ShopInsightsOut, SoldItemOut
from app.services import money_rules as mr
from app.services.courier import BANGLADESH
from app.services.public_view import first_name

Z = Decimal("0")
TOP_ITEMS = 10
TOP_CUSTOMERS = 20


def local_day(at: datetime) -> date:
    return at.astimezone(BANGLADESH).date()


def last_days(n: int) -> list[date]:
    today = local_day(utcnow())
    return [today - timedelta(days=n - 1 - i) for i in range(n)]


def midnight(day: date) -> datetime:
    return datetime.combine(day, datetime.min.time(), tzinfo=BANGLADESH)


def _sunday(day: date) -> date:
    return day - timedelta(days=(day.weekday() + 1) % 7)


async def summary(db: AsyncSession, shop: User, *, days: int, by: str) -> ShopInsightsOut:
    dates = last_days(days)
    since = midnight(dates[0])
    mine = Order.seller_id == shop.id
    done_where = (mine, Order.status == S.COMPLETED, Order.completed_at >= since)

    done = (await db.execute(select(Order.completed_at, Order.items_total, Order.buyer_id).where(*done_where))).all()
    bucket = _sunday if by == "week" else (lambda d: d)
    points: dict[date, list] = {bucket(d): [0, Z] for d in dates}
    per_buyer: dict[uuid.UUID, int] = defaultdict(int)
    for at, total, buyer in done:
        point = points[bucket(local_day(at))]
        point[0] += 1
        point[1] += total
        per_buyer[buyer] += 1

    by_status = (await db.execute(select(Order.status, func.count()).where(mine, Order.created_at >= since).group_by(Order.status))).all()
    units = func.sum(OrderItem.quantity)
    items = (await db.execute(
        select(OrderItem.listing_id, func.max(OrderItem.title_snapshot), units, func.sum(OrderItem.quantity * OrderItem.unit_price))
        .join(Order, Order.id == OrderItem.order_id).where(*done_where)
        .group_by(OrderItem.listing_id).order_by(units.desc(), OrderItem.listing_id).limit(TOP_ITEMS)
    )).all()

    back = sorted((b for b, n in per_buyer.items() if n > 1), key=lambda b: (-per_buyer[b], b))
    shown = back[:TOP_CUSTOMERS]
    names = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(shown)))).all())

    # how long the counter takes: accepted -> ready, on pickup orders
    steps = (await db.execute(
        select(OrderEvent.order_id, OrderEvent.to_status, OrderEvent.created_at).join(Order, Order.id == OrderEvent.order_id)
        .where(mine, Order.fulfillment == Fulfillment.PICKUP, Order.created_at >= since,
               OrderEvent.to_status.in_([S.SELLER_ACCEPTED.value, S.READY_FOR_PICKUP.value]))
    )).all()
    times: dict[uuid.UUID, dict[str, datetime]] = defaultdict(dict)
    for order_id, to, at in steps:
        times[order_id][to] = at
    took = [(t[S.READY_FOR_PICKUP.value] - t[S.SELLER_ACCEPTED.value]).total_seconds() / 60 for t in times.values() if len(t) == 2]

    return ShopInsightsOut(
        days=days, by=by,
        revenue=mr.q(sum((total for _, total, _ in done), Z)), orders=len(done),
        series=[SalesPointOut(date=d, orders=n, revenue=mr.q(total)) for d, (n, total) in sorted(points.items())],
        by_status={s.value: n for s, n in by_status},
        top_items=[SoldItemOut(listing_id=i, title=t, units=int(u), revenue=mr.q(r)) for i, t, u, r in items],
        customers=CustomersOut(total=len(per_buyer), repeat=len(back), top=[CustomerOut(first_name=first_name(names.get(b, "")), orders=per_buyer[b]) for b in shown]),
        prep_minutes=round(sum(took) / len(took)) if took else None, prep_orders=len(took),
    )


def to_csv(d: ShopInsightsOut, report: str) -> str:
    if report == "items":
        return csvsafe.write(("item", "units", "revenue"), [(i.title, i.units, i.revenue) for i in d.top_items])
    if report == "customers":
        return csvsafe.write(("first_name", "orders"), [(c.first_name, c.orders) for c in d.customers.top])
    return csvsafe.write(("date", "orders", "revenue"), [(p.date.isoformat(), p.orders, p.revenue) for p in d.series])
