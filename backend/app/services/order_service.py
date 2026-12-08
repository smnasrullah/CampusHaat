"""Order use-cases. Routers stay thin; money/state rules live here (and are covered by tests)."""
from __future__ import annotations

import logging
import secrets
import uuid
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, forbidden, not_found
from app.models import (
    DeliveryOffer,
    DeliveryProfile,
    Listing,
    Order,
    OrderEvent,
    OrderItem,
    User,
)
from app.models.base import utcnow
from app.models.enums import (
    Fulfillment,
    LedgerTxnKind,
    ListingStatus,
    OfferStatus,
    OrderStatus as S,
    PaymentMethod,
)
from app.services import chat, ledger, money_rules as mr, order_state, stock
from app.services.common import notify
from app.services.visibility import SELLER_MAY_SELL

log = logging.getLogger("campushaat.orders")

_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

# how the buyer may pay the item price, per fulfillment (decision 1, docs/09). Escrow pickup is not built yet.
ITEM_PAYMENT = {
    Fulfillment.DELIVERY: {PaymentMethod.COD, PaymentMethod.ESCROW},
    Fulfillment.PICKUP: {PaymentMethod.COD, PaymentMethod.CASH_AT_PICKUP},
}


def new_order_no() -> str:
    return "CH-" + "".join(secrets.choice(_ALPHABET) for _ in range(8))


def actor_for(order: Order, user: User) -> str:
    """Resolve the user's role *on this order*. Taking part wins over being an admin: an admin who buys, sells or
    delivers acts only as that, and can never decide their own order with admin powers."""

    if user.id == order.buyer_id:
        return order_state.BUYER
    if user.id == order.seller_id:
        return order_state.SELLER
    if order.courier_id and user.id == order.courier_id:
        return order_state.COURIER
    if user.is_admin:
        return order_state.ADMIN
    raise forbidden("not_order_participant")


async def get_order(db: AsyncSession, order_id: uuid.UUID) -> Order:
    stmt = select(Order).where(Order.id == order_id)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        # serialize concurrent transitions on the same order; re-read it even if this session already holds a copy
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    order = (await db.execute(stmt)).scalar_one_or_none()
    if order is None:
        raise not_found("order_not_found")
    return order


async def _locked_listings(db: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, Listing]:
    """Row locks (PostgreSQL) before stock is read and changed, always in id order so two orders cannot deadlock."""
    stmt = select(Listing).where(Listing.id.in_(ids)).order_by(Listing.id).execution_options(populate_existing=True)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update(key_share=True)
    return {row.id: row for row in (await db.execute(stmt)).scalars()}


async def _restock(db: AsyncSession, order: Order, actor_id: uuid.UUID | None) -> None:
    listings = await _locked_listings(db, {it.listing_id for it in order.items})
    for it in order.items:
        listing = listings[it.listing_id]
        stock.move(db, listing, listing.quantity + it.quantity, stock.RESTOCK, actor_id, order.id)
        if listing.status == ListingStatus.SOLD and listing.sold_marked_at is None:
            listing.status = ListingStatus.ACTIVE


async def apply_transition(
    db: AsyncSession, order: Order, to: S, actor: str, actor_id: uuid.UUID | None, note: str | None = None
) -> Order:
    order_state.check_transition(order.status, to, actor, order.fulfillment)
    prev = order.status
    if prev == S.PLACED and to in (S.SELLER_ACCEPTED, S.AWAITING_COURIER_SELECTION):
        from app.services.shop import queue as shop_queue  # local import: it reads orders through these rules

        await shop_queue.require_may_accept(db, order)
    order.status = to
    order.events.append(OrderEvent(order_id=order.id, actor_id=actor_id, from_status=prev.value, to_status=to.value, note=note))
    now = utcnow()
    if to == S.DELIVERED:
        order.delivered_at = now
    if to == S.COMPLETED:
        order.completed_at = now
    if to == S.READY_FOR_PICKUP:
        order.ready_at = now
    if to in order_state.RESTOCK_ON:
        await _restock(db, order, actor_id)

    # --- money: same DB transaction as the status change ---
    if to == S.COMPLETED:
        await release_order(db, order, actor_id)
    if to == S.CANCELLED:
        from app.services import refunds  # local import: refunds uses apply_transition too

        await refunds.open_for_paid_cancellation(db, order, actor_id)

    # --- side effects: chat system message + notifications ---
    conv = await chat.ensure_order_conversation(db, order)  # adds the courier once assigned
    texts = {
        S.SELLER_ACCEPTED: "Seller accepted the order.",
        S.READY_FOR_PICKUP: "Your order is ready for pickup.",
        S.AWAITING_COURIER_SELECTION: "Seller accepted. Delivery partners can now send offers.",
        S.COURIER_ASSIGNED: "Delivery fee verified. A courier has been assigned.",
        S.PICKED_UP_BY_COURIER: "Courier has collected the item.",
        S.OUT_FOR_DELIVERY: "Your order is out for delivery.",
        S.DELIVERED: "Courier marked the order delivered. Please confirm receipt.",
        S.COMPLETED: "Order completed.",
        S.CANCELLED: "Order cancelled.",
        S.SELLER_REJECTED: "Seller declined the order.",
    }
    if to in texts:
        await chat.system_message(db, conv, f"order.{to.value}", texts[to], order_no=order.order_no)
    # these two have their own type so users can switch their email / push on and off
    kind = {S.COURIER_ASSIGNED: "fee_verified", S.DELIVERED: "order_delivered"}.get(to, "order_status")
    # the courier is told what it means for them: go and collect; there is a dispute
    for_courier = {S.COURIER_ASSIGNED: "pickup_ready", S.DISPUTED: "order_disputed"}.get(to, kind)
    for uid in {order.buyer_id, order.seller_id, order.courier_id} - {None, actor_id}:
        await notify(db, uid, for_courier if uid == order.courier_id else kind, order_id=order.id, order_no=order.order_no, status=to.value)
    if prev == S.PLACED and to == S.AWAITING_COURIER_SELECTION:
        from app.services import courier

        await courier.announce_request(db, order)

    return order


def amount_parts(order: Order) -> tuple[Decimal, Decimal]:
    """(delivery fee, item price) the buyer pays to the platform. Item price only for escrow orders."""
    items = mr.q(order.items_total) if order.item_payment_method == PaymentMethod.ESCROW else mr.ZERO
    return mr.q(order.delivery_fee or 0), items


async def release_order(db: AsyncSession, order: Order, actor_id: uuid.UUID | None) -> None:
    """COMPLETED (buyer confirmed, auto-complete after the dispute window, or admin): held money becomes payable."""
    fee, items = await ledger.held_parts(db, order)
    if fee + items == 0:
        return  # pickup / never paid through the platform
    s = mr.settle(fee, items, order.commission_percent)
    await ledger.settle_order(db, order, s, LedgerTxnKind.RELEASE, actor_id, memo="released on completion")
    if order.courier_id and s.courier:
        dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == order.courier_id))).scalar_one_or_none()
        if dp:
            dp.completed_count += 1
        await notify(db, order.courier_id, "earning_released", order_id=order.id, order_no=order.order_no, amount=s.courier)
    if s.seller > 0:
        await notify(db, order.seller_id, "earning_released", order_id=order.id, order_no=order.order_no, amount=s.seller)


async def place_order(
    db: AsyncSession,
    buyer: User,
    items: list[tuple[uuid.UUID, int]],
    fulfillment: Fulfillment,
    item_payment_method,
    drop_area_id: uuid.UUID | None,
    drop_address_enc: str | None,
    note: str | None,
) -> Order:
    if not items:
        raise bad_request("empty_order")
    found = await _locked_listings(db, {lid for lid, _ in items})
    listings: dict[uuid.UUID, Listing] = {}
    for lid, _ in items:
        row = found.get(lid)
        if row is None or row.status != ListingStatus.ACTIVE:
            raise bad_request("listing_unavailable", str(lid))
        listings[lid] = row
    sellers = {row.seller_id for row in listings.values()}
    if len(sellers) != 1:
        raise bad_request("multi_seller_not_supported", "Create one order per seller")
    seller_id = sellers.pop()
    allowed = select(Listing.id).where(Listing.id.in_(listings), SELLER_MAY_SELL)
    if len((await db.execute(allowed)).all()) != len(listings):
        raise bad_request("listing_unavailable")
    if seller_id == buyer.id:
        raise bad_request("cannot_buy_own_listing")
    if fulfillment == Fulfillment.DELIVERY and (drop_area_id is None or not drop_address_enc):
        raise bad_request("drop_address_required")
    if item_payment_method not in ITEM_PAYMENT[fulfillment]:
        raise bad_request("invalid_item_payment_method")
    if item_payment_method == PaymentMethod.ESCROW and not get_settings().escrow_enabled:
        raise bad_request("escrow_disabled")

    total = Decimal("0")
    order = Order(
        id=uuid.uuid4(),  # needed by the stock history before the first flush
        order_no=new_order_no(),
        buyer_id=buyer.id,
        seller_id=seller_id,
        shop_id=next(iter(listings.values())).shop_id,
        fulfillment=fulfillment,
        item_payment_method=item_payment_method,
        items_total=Decimal("0"),
        pickup_area_id=next(iter(listings.values())).area_id,
        drop_area_id=drop_area_id,
        drop_address_enc=drop_address_enc,
        buyer_note=note,
        status=S.PLACED,
        items=[],
        events=[],  # initialise collections: lazy-loading them after flush would need IO inside async code
    )
    for lid, qty in items:
        if qty < 1:
            raise bad_request("invalid_quantity")
        listing = listings[lid]
        if listing.quantity < qty:
            raise bad_request("insufficient_stock", listing.title)
        before = listing.quantity
        stock.move(db, listing, before - qty, stock.ORDER, buyer.id, order.id)
        await stock.warn_if_low(db, listing, before)
        if listing.quantity == 0:
            listing.status = ListingStatus.SOLD
        total += Decimal(listing.price) * qty
        order.items.append(OrderItem(listing_id=lid, title_snapshot=listing.title, unit_price=listing.price, quantity=qty))
    order.items_total = total
    db.add(order)
    await db.flush()
    order.events.append(OrderEvent(order_id=order.id, actor_id=buyer.id, from_status=None, to_status=S.PLACED.value))
    conv = await chat.ensure_order_conversation(db, order)
    await chat.system_message(db, conv, "order.placed", f"Order {order.order_no} placed.", order_no=order.order_no)
    await notify(db, seller_id, "order_new", order_id=order.id, order_no=order.order_no)
    return order


async def create_offer(db: AsyncSession, order: Order, courier: User, fee: Decimal, eta_minutes: int, note: str | None) -> DeliveryOffer:
    if order.status != S.AWAITING_COURIER_SELECTION:
        raise bad_request("order_not_open_for_offers")
    if courier.id in (order.buyer_id, order.seller_id):
        raise bad_request("cannot_deliver_own_order")
    if fee <= 0 or eta_minutes <= 0:
        raise bad_request("invalid_offer")
    existing = (
        await db.execute(select(DeliveryOffer).where(DeliveryOffer.order_id == order.id, DeliveryOffer.courier_id == courier.id))
    ).scalar_one_or_none()
    if existing:
        if existing.status not in (OfferStatus.OFFERED, OfferStatus.WITHDRAWN):
            raise bad_request("offer_locked")
        existing.fee, existing.eta_minutes, existing.note, existing.status = fee, eta_minutes, note, OfferStatus.OFFERED
        offer = existing
    else:
        offer = DeliveryOffer(order_id=order.id, courier_id=courier.id, fee=fee, eta_minutes=eta_minutes, note=note)
        db.add(offer)
    await notify(db, order.buyer_id, "delivery_offer", order_id=order.id, order_no=order.order_no)
    return offer


async def select_offer(db: AsyncSession, order: Order, buyer: User, offer_id: uuid.UUID) -> Order:
    if order.buyer_id != buyer.id:
        raise forbidden("not_order_buyer")
    # check first: a second concurrent select waits for the order row lock, then fails here without touching anything
    order_state.check_transition(order.status, S.AWAITING_FEE_PAYMENT, order_state.BUYER, order.fulfillment)
    offer = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.id == offer_id, DeliveryOffer.order_id == order.id))).scalar_one_or_none()
    if offer is None or offer.status != OfferStatus.OFFERED:
        raise bad_request("offer_unavailable")
    # re-selection after "change courier": free the previously selected offer
    for o in (await db.execute(select(DeliveryOffer).where(DeliveryOffer.order_id == order.id))).scalars():
        o.status = OfferStatus.SELECTED if o.id == offer.id else (OfferStatus.OFFERED if o.status == OfferStatus.SELECTED else o.status)
    order.courier_id = offer.courier_id
    order.selected_offer_id = offer.id
    order.delivery_fee = offer.fee
    order.commission_percent = get_settings().delivery_commission_percent  # fixed for this order from now on
    await apply_transition(db, order, S.AWAITING_FEE_PAYMENT, order_state.BUYER, buyer.id)
    await notify(db, offer.courier_id, "offer_selected", order_id=order.id, order_no=order.order_no)
    return order


async def change_courier(db: AsyncSession, order: Order, buyer: User) -> Order:
    """Buyer drops the chosen courier before paying; that offer is open again."""
    if order.buyer_id != buyer.id:
        raise forbidden("not_order_buyer")
    order_state.check_transition(order.status, S.AWAITING_COURIER_SELECTION, order_state.BUYER, order.fulfillment)
    if order.selected_offer_id:
        old = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.id == order.selected_offer_id))).scalar_one_or_none()
        if old and old.status == OfferStatus.SELECTED:
            old.status = OfferStatus.OFFERED
    order.courier_id, order.selected_offer_id, order.delivery_fee = None, None, Decimal("0")
    await apply_transition(db, order, S.AWAITING_COURIER_SELECTION, order_state.BUYER, buyer.id, "buyer changed courier")
    return order


async def _each_due(db: AsyncSession, ids: list[uuid.UUID], act) -> int:
    """One order per transaction: lock it, let `act` re-check and apply, commit. One broken order (e.g. a ledger
    mismatch) is logged and does not hold back the others."""
    done = 0
    for order_id in ids:
        try:
            if await act(await get_order(db, order_id)):
                done += 1
            await db.commit()
        except Exception as e:  # noqa: BLE001 - see above; no PII in the log
            await db.rollback()
            log.error("scheduled order change %s failed: %s", order_id, getattr(e, "detail", None) or type(e).__name__)
    return done


async def auto_complete_delivered(db: AsyncSession) -> int:
    """Run periodically (scheduler): buyer silent for N hours after DELIVERED -> COMPLETED. Commits."""
    cutoff = utcnow() - timedelta(hours=get_settings().auto_complete_hours)
    ids = list((await db.execute(select(Order.id).where(Order.status == S.DELIVERED, Order.delivered_at <= cutoff))).scalars())

    async def complete(o: Order) -> bool:
        if o.status != S.DELIVERED or o.delivered_at is None or o.delivered_at > cutoff:
            return False  # the buyer confirmed or disputed in the meantime
        await apply_transition(db, o, S.COMPLETED, order_state.SYSTEM, None, note="auto-completed")
        return True

    return await _each_due(db, ids, complete)


async def expire_unpaid(db: AsyncSession) -> int:
    """Run periodically (scheduler): a courier was chosen but nothing was paid for N hours -> CANCELLED, stock back.
    An order whose payment is being checked (FEE_VERIFYING) is never touched. Commits."""
    cutoff = utcnow() - timedelta(hours=get_settings().unpaid_order_hours)
    recent = select(OrderEvent.id).where(
        OrderEvent.order_id == Order.id, OrderEvent.to_status == S.AWAITING_FEE_PAYMENT.value, OrderEvent.created_at > cutoff
    )
    ids = list((await db.execute(select(Order.id).where(Order.status == S.AWAITING_FEE_PAYMENT, ~recent.exists()))).scalars())

    async def cancel(o: Order) -> bool:
        waiting_since = max((e.created_at for e in o.events if e.to_status == S.AWAITING_FEE_PAYMENT.value), default=o.created_at)
        if o.status != S.AWAITING_FEE_PAYMENT or waiting_since > cutoff:
            return False
        if await ledger.held_for_order(db, o) != 0:  # cannot happen in this state: leave it for an admin
            log.error("unpaid order %s holds money, not expiring it", o.id)
            return False
        if o.selected_offer_id:
            offer = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.id == o.selected_offer_id))).scalar_one_or_none()
            if offer:
                offer.status = OfferStatus.EXPIRED
        await apply_transition(db, o, S.CANCELLED, order_state.SYSTEM, None, note="not paid in time")
        return True

    return await _each_due(db, ids, cancel)
