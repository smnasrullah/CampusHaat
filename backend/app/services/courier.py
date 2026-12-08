"""Rules of the courier's side: who they are, where they serve, and what an order tells them.

An order belongs to the buyer and the seller. A courier learns about it in steps: open requests show items and areas
only (schemas CourierRequestOut); once selected they see the order without anything the buyer wrote; the buyer's note and
the delivery address come with the assignment (fee verified), and the address leaves again on delivery.
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import conflict, not_found
from app.core.security import decrypt_str
from app.models import DeliveryProfile, DeliveryRule, Order, User
from app.models.enums import OrderStatus as S
from app.schemas.api import OrderOut
from app.services.geo import area_with_descendants

# selected by the buyer, the fee not yet verified: not their job yet
UNPAID = {S.AWAITING_FEE_PAYMENT, S.FEE_VERIFYING}
# the job is running: the only time the delivery address is needed
ON_THE_ROAD = {S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER, S.OUT_FOR_DELIVERY}


async def profile(db: AsyncSession, courier: User) -> DeliveryProfile:
    return (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()


async def current_rules(db: AsyncSession) -> DeliveryRule | None:
    return (await db.execute(select(DeliveryRule).where(DeliveryRule.is_active).order_by(DeliveryRule.version.desc()))).scalars().first()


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
