"""Rules of the courier's side: who they are, where they serve, and what an order tells them.

An order belongs to the buyer and the seller. A courier learns about it in steps: open requests show items and areas
only (schemas CourierRequestOut); once selected they see the order without anything the buyer wrote; the buyer's note and
the delivery address come with the assignment (fee verified), and the address leaves again on delivery.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, conflict, not_found
from app.core.security import decrypt_str
from app.models import Area, DeliveryProfile, DeliveryRule, Order, User
from app.models.base import utcnow
from app.models.enums import OrderStatus as S
from app.schemas.api import CourierProfileIn, OrderOut
from app.services.geo import area_with_descendants
from app.services.notifications import notify

# selected by the buyer, the fee not yet verified: not their job yet
UNPAID = {S.AWAITING_FEE_PAYMENT, S.FEE_VERIFYING}
# the job is running: the only time the delivery address is needed
ON_THE_ROAD = {S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER, S.OUT_FOR_DELIVERY}
BANGLADESH = timezone(timedelta(hours=6))  # one zone, no daylight saving


async def profile(db: AsyncSession, courier: User) -> DeliveryProfile:
    return (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()


async def current_rules(db: AsyncSession) -> DeliveryRule | None:
    return (await db.execute(select(DeliveryRule).where(DeliveryRule.is_active).order_by(DeliveryRule.version.desc()))).scalars().first()


def on_duty(dp: DeliveryProfile, now: datetime | None = None) -> bool:
    """Switched on, and inside the working hours if any are set. A shift past midnight belongs to the day it began."""
    if not dp.available:
        return False
    local = (now or utcnow()).astimezone(BANGLADESH)
    day, clock = local.weekday(), local.strftime("%H:%M")
    start, end = dp.work_start, dp.work_end
    if start and end:
        if start < end:
            if not start <= clock < end:
                return False
        elif clock < end:
            day = (day - 1) % 7
        elif clock < start:
            return False
    return not dp.work_days or day in dp.work_days


def touch(dp: DeliveryProfile) -> None:
    """The courier did something on purpose (not a screen polling by itself)."""
    dp.last_active_at = utcnow()


async def update_profile(db: AsyncSession, dp: DeliveryProfile, body: CourierProfileIn) -> list[str]:
    """Vehicle, service areas, working hours. Returns the names of what was sent (for the audit trail, no values)."""
    sent = body.model_fields_set
    if body.service_area_ids is not None:
        ids = list(dict.fromkeys(body.service_area_ids))
        found = set((await db.execute(select(Area.id).where(Area.id.in_(ids)))).scalars())
        if found != set(ids):
            raise bad_request("unknown_area")
        dp.service_area_ids = [str(i) for i in ids]
    if body.vehicle is not None:
        dp.vehicle = body.vehicle
    if body.work_days is not None:
        dp.work_days = sorted(set(body.work_days))
    if {"work_start", "work_end"} & sent:
        dp.work_start, dp.work_end = body.work_start, body.work_end
    touch(dp)
    return sorted(sent)


async def switch_off_idle(db: AsyncSession) -> int:
    """For the scheduler: available couriers who did nothing for a while and have no job. Safe to run any number of times."""
    cutoff = utcnow() - timedelta(hours=get_settings().courier_idle_off_hours)
    busy = select(Order.courier_id).where(Order.courier_id.is_not(None), Order.status.in_(ON_THE_ROAD | UNPAID))
    stmt = select(DeliveryProfile).where(DeliveryProfile.available, DeliveryProfile.last_active_at < cutoff, DeliveryProfile.user_id.not_in(busy))
    rows = (await db.execute(stmt)).scalars().all()
    for dp in rows:
        dp.available = False
        await notify(db, dp.user_id, "courier_auto_off")
    await db.commit()
    return len(rows)


async def served_areas(db: AsyncSession, dp: DeliveryProfile) -> set[uuid.UUID]:
    served: set[uuid.UUID] = set()
    for area in dp.service_area_ids:
        served.update(await area_with_descendants(db, uuid.UUID(area)))
    return served


async def require_served(db: AsyncSession, dp: DeliveryProfile, order: Order) -> None:
    """Outside the courier's areas an order does not exist for them (they never saw it in their requests)."""
    served = await served_areas(db, dp)
    if order.pickup_area_id not in served and order.drop_area_id not in served:
        raise not_found("order_not_found")


def order_out(order: Order, viewer: User) -> OrderOut:
    """The order as `viewer` may read it. Buyer, seller and admin: whole. Its courier: without other people's words."""
    out = OrderOut.model_validate(order)
    if order.courier_id != viewer.id or viewer.id in (order.buyer_id, order.seller_id):
        return out
    if order.status in UNPAID:
        out.buyer_note = None
    out.events = [e if e.actor_id == viewer.id else e.model_copy(update={"note": None}) for e in out.events]
    return out


def delivery_address(order: Order, courier: User) -> str:
    if order.courier_id != courier.id:
        raise not_found("order_not_found")
    if order.status not in ON_THE_ROAD or not order.drop_address_enc:
        raise conflict("address_not_available", "The address is shown to the assigned courier while the delivery is running.")
    return decrypt_str(order.drop_address_enc)
