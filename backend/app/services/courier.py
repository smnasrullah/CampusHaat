"""Rules of the courier's side: who they are, where they serve, and what an order tells them.

An order belongs to the buyer and the seller. A courier learns about it in steps: open requests show items and areas
only (schemas CourierRequestOut); once selected they see the order without anything the buyer wrote; the buyer's note and
the delivery address come with the assignment (fee verified), and the address leaves again on delivery.
"""
from __future__ import annotations

import hmac
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import kv
from app.core.config import get_settings
from app.core.errors import bad_request, conflict, not_found, too_many
from app.core.security import blind_index, decrypt_str
from app.models import Area, Category, DeliveryOffer, DeliveryProfile, DeliveryRule, Listing, Order, User
from app.models.base import utcnow
from app.models.enums import AccountStatus, ApprovalStatus, OfferStatus, OrderStatus as S
from app.schemas.api import CourierProfileIn, CourierRequestOut, DeliveredIn, FeeHintOut, LocalNameOut, MyOfferOut, MyOfferRowOut, OrderOut
from app.services import money_rules as mr
from app.services.geo import area_with_ancestors, area_with_descendants
from app.services.notifications import notify

# selected by the buyer, the fee not yet verified: not their job yet
UNPAID = {S.AWAITING_FEE_PAYMENT, S.FEE_VERIFYING}
# the job is running: the only time the delivery address is needed
ON_THE_ROAD = {S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER, S.OUT_FOR_DELIVERY}
BANGLADESH = timezone(timedelta(hours=6))  # one zone, no daylight saving
CODE_TRIES = 5  # wrong handoff codes per order, then only "without a code" is left
CODE_TRIES_KEPT = 30 * 24 * 3600
HINT_FROM = 5  # fewer finished deliveries than this: no fee hint (it would point at single people's prices)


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


async def _approved(db: AsyncSession) -> list[DeliveryProfile]:
    stmt = (select(DeliveryProfile).join(User, User.id == DeliveryProfile.user_id)
            .where(DeliveryProfile.approval_status == ApprovalStatus.APPROVED, User.status == AccountStatus.ACTIVE))
    return list((await db.execute(stmt)).scalars())


async def announce_request(db: AsyncSession, order: Order) -> None:
    """Tell the couriers who are on duty and serve the pickup or the drop. Only the order number goes with it."""
    near = {str(a) for a in await area_with_ancestors(db, {a for a in (order.pickup_area_id, order.drop_area_id) if a})}
    for dp in await _approved(db):
        if dp.user_id not in (order.buyer_id, order.seller_id) and on_duty(dp) and near & set(dp.service_area_ids):
            await notify(db, dp.user_id, "courier_request", target=("delivery_requests", None), order_no=order.order_no)


async def announce_rules(db: AsyncSession, version: int) -> None:
    for dp in await _approved(db):
        await notify(db, dp.user_id, "rules_updated", target=("delivery_rules", None), version=version)


async def switch_off_idle(db: AsyncSession) -> int:
    """For the scheduler: available couriers who did nothing for a while and have no job. Safe to run any number of times."""
    cutoff = utcnow() - timedelta(hours=get_settings().courier_idle_off_hours)
    busy = select(Order.courier_id).where(Order.courier_id.is_not(None), Order.status.in_(ON_THE_ROAD | UNPAID))
    stmt = select(DeliveryProfile).where(DeliveryProfile.available, DeliveryProfile.last_active_at < cutoff, DeliveryProfile.user_id.not_in(busy))
    rows = (await db.execute(stmt)).scalars().all()
    for dp in rows:
        dp.available = False
        await notify(db, dp.user_id, "courier_auto_off", target=("delivery_availability", None))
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
    out.courier_net = mr.settle(order.delivery_fee, mr.ZERO, order.commission_percent).courier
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


def offer_state(offer: DeliveryOffer, order: Order) -> str:
    if offer.status == OfferStatus.WITHDRAWN:
        return "withdrawn"
    if order.status in (S.CANCELLED, S.SELLER_REJECTED):
        return "closed"
    if order.selected_offer_id == offer.id:
        return "selected"
    if order.selected_offer_id is not None:
        return "not_picked"
    return "sent" if order.status == S.AWAITING_COURIER_SELECTION else "closed"


def _mine(offer: DeliveryOffer, order: Order) -> dict:
    return {"id": offer.id, "fee": offer.fee, "eta_minutes": offer.eta_minutes, "note": offer.note, "state": offer_state(offer, order)}


async def fee_hints(db: AsyncSession, orders: list[Order]) -> dict[tuple[uuid.UUID, uuid.UUID], tuple]:
    pairs = {(o.pickup_area_id, o.drop_area_id) for o in orders if o.pickup_area_id and o.drop_area_id}
    if not pairs:
        return {}
    stmt = select(Order.pickup_area_id, Order.drop_area_id, Order.delivery_fee).where(
        Order.status == S.COMPLETED, Order.delivery_fee > 0,
        Order.pickup_area_id.in_({p for p, _ in pairs}), Order.drop_area_id.in_({d for _, d in pairs}),
    )
    fees: dict[tuple, list] = {}
    for pickup, drop, fee in (await db.execute(stmt)).all():
        if (pickup, drop) in pairs:
            fees.setdefault((pickup, drop), []).append(fee)
    out = {}
    for pair, values in fees.items():
        if len(values) >= HINT_FROM:
            values.sort()
            out[pair] = (values[len(values) // 4], values[(3 * len(values)) // 4])
    return out


async def _categories(db: AsyncSession, orders: list[Order]) -> dict[uuid.UUID, list[LocalNameOut]]:
    """order id -> the category names of what is in it (no listing ids: those lead to the seller)."""
    listing_ids = {i.listing_id for o in orders for i in o.items}
    if not listing_ids:
        return {}
    stmt = select(Listing.id, Category).join(Category, Category.id == Listing.category_id).where(Listing.id.in_(listing_ids))
    of = {lid: cat for lid, cat in (await db.execute(stmt)).all()}
    return {o.id: [LocalNameOut.model_validate(c) for c in {of[i.listing_id].id: of[i.listing_id] for i in o.items if i.listing_id in of}.values()] for o in orders}


async def requests_out(db: AsyncSession, courier: User, orders: list[Order]) -> list[CourierRequestOut]:
    ids = [o.id for o in orders]
    mine = {x.order_id: x for x in (await db.execute(select(DeliveryOffer).where(DeliveryOffer.courier_id == courier.id, DeliveryOffer.order_id.in_(ids)))).scalars()}
    hints, categories = await fee_hints(db, orders), await _categories(db, orders)
    out = []
    for o in orders:
        row = CourierRequestOut.model_validate(o)
        row.categories = categories.get(o.id, [])
        if o.id in mine:
            row.my_offer = MyOfferOut(**_mine(mine[o.id], o))
        if hint := hints.get((o.pickup_area_id, o.drop_area_id)):
            row.fee_hint = FeeHintOut(low=hint[0], high=hint[1])
        out.append(row)
    return out


async def my_offers(db: AsyncSession, courier: User) -> list[MyOfferRowOut]:
    stmt = (select(DeliveryOffer, Order).join(Order, Order.id == DeliveryOffer.order_id)
            .where(DeliveryOffer.courier_id == courier.id).order_by(DeliveryOffer.updated_at.desc()).limit(100))
    return [
        MyOfferRowOut(**_mine(offer, order), order_id=order.id, order_no=order.order_no, pickup_area_id=order.pickup_area_id,
                      drop_area_id=order.drop_area_id, items=[{"title_snapshot": i.title_snapshot, "quantity": i.quantity} for i in order.items],
                      created_at=offer.created_at)
        for offer, order in (await db.execute(stmt)).all()
    ]


# ------------------------------------------------------------ proof of handoff
def handoff_code(order_id: uuid.UUID) -> str:
    """Four digits the buyer reads to the courier at the door, or to the shop at its counter. Derived with the server
    key: nothing is stored."""
    return f"{int(blind_index(f'handoff:{order_id}')[:12], 16) % 10000:04d}"


def buyer_code(order: Order, user: User) -> str:
    if order.buyer_id != user.id:
        raise not_found("order_not_found")
    at_the_counter = order.shop_id is not None and order.status == S.READY_FOR_PICKUP
    if order.status not in ON_THE_ROAD and not at_the_counter:
        raise conflict("handoff_code_not_available")
    return handoff_code(order.id)


async def handoff_note(order: Order, body: DeliveredIn | None) -> str:
    """Checks the proof and returns the timeline note that records which kind it was."""
    code, reason = (body.code, (body.no_code_reason or "").strip()) if body else (None, "")
    if bool(code) == bool(reason):
        raise bad_request("handoff_proof_required", "Send the buyer's code, or why there is none.")
    if reason:
        return f"handoff: no code: {reason}"
    key = f"handoff-att:{order.id}"
    if int(await kv.get_kv().get(key) or 0) >= CODE_TRIES:
        raise too_many("handoff_code_locked")
    if not hmac.compare_digest(code, handoff_code(order.id)):
        await kv.get_kv().incr(key, CODE_TRIES_KEPT)  # kept outside the transaction this error rolls back
        raise bad_request("wrong_handoff_code")
    return "handoff: code"
