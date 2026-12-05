"""Buyer / seller / courier order endpoints. State rules live in services.order_state + order_service."""
import uuid

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import or_, select

from app.core.config import get_settings
from app.core.deps import DB, ActiveUser, CourierUser, IdempotencyKey, MemberUser, audit
from app.core.errors import bad_request, forbidden, not_found
from app.core.ratelimit import RateLimit
from app.core.security import decrypt_str, encrypt_str
from app.models import DeliveryOffer, DeliveryProfile, DeliveryRule, Order, Payout, User
from app.models.enums import (
    Fulfillment,
    OfferStatus,
    OrderStatus as S,
    PayeeKind,
    PaymentMethod,
)
from app.schemas.api import (
    CourierRequestOut,
    DeliveryRuleOut,
    FeePaymentIn,
    GatewayCheckoutIn,
    GatewayCheckoutOut,
    GatewayReturnIn,
    PaymentMethodOut,
    OfferIn,
    OfferOut,
    OrderIn,
    OrderMoneyOut,
    OrderOut,
    PaymentOut,
    PayoutAccountIn,
    PayoutAccountOut,
    PayoutOut,
    ReasonIn,
    WalletOut,
)
from app.services import idempotency as idem
from app.services.geo import area_with_descendants
from app.services import gateway_payments as gateway
from app.services import money_view, payments, payouts
from app.services import order_service as svc
from app.services.payment_providers import channel_for
from app.services import order_state as st

router = APIRouter(tags=["orders"])


@router.post("/orders", response_model=OrderOut, status_code=201)
async def create_order(body: OrderIn, db: DB, user: MemberUser, request: Request):
    """Only a `user` account buys; shop, courier and admin accounts cannot place orders."""
    order = await svc.place_order(
        db,
        user,
        [(i.listing_id, i.quantity) for i in body.items],
        body.fulfillment,
        body.item_payment_method,
        body.drop_area_id,
        encrypt_str(body.drop_address) if body.drop_address else None,
        body.note,
    )
    await audit(db, "order.place", user, "order", order.id, request)
    return order


@router.get("/orders", response_model=list[OrderOut])
async def my_orders(db: DB, user: ActiveUser, as_: str = Query(default="buyer", alias="as", pattern="^(buyer|seller|courier)$"), status: S | None = None):
    col = {"buyer": Order.buyer_id, "seller": Order.seller_id, "courier": Order.courier_id}[as_]
    stmt = select(Order).where(col == user.id).order_by(Order.created_at.desc()).limit(100)
    if status:
        stmt = stmt.where(Order.status == status)
    return (await db.execute(stmt)).scalars().all()


@router.get("/orders/{order_id}", response_model=OrderOut)
async def get_order(order_id: uuid.UUID, db: DB, user: ActiveUser):
    order = await svc.get_order(db, order_id)
    svc.actor_for(order, user)  # raises if not a participant/admin
    return order


async def _act(order_id: uuid.UUID, to: S, db, user, request: Request, note: str | None = None, must_be: str | None = None):
    order = await svc.get_order(db, order_id)
    actor = svc.actor_for(order, user)
    if must_be and actor != must_be and actor != st.ADMIN:
        raise forbidden("not_allowed_for_actor")
    await svc.apply_transition(db, order, to, actor, user.id, note)
    await audit(db, f"order.{to.value}", user, "order", order.id, request)
    return order


@router.post("/orders/{order_id}/accept", response_model=OrderOut)
async def accept(order_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    order = await svc.get_order(db, order_id)
    to = S.AWAITING_COURIER_SELECTION if order.fulfillment == Fulfillment.DELIVERY else S.SELLER_ACCEPTED
    return await _act(order_id, to, db, user, request, must_be=st.SELLER)


@router.post("/orders/{order_id}/reject", response_model=OrderOut)
async def reject(order_id: uuid.UUID, body: ReasonIn, db: DB, user: ActiveUser, request: Request):
    return await _act(order_id, S.SELLER_REJECTED, db, user, request, body.reason, st.SELLER)


@router.post("/orders/{order_id}/cancel", response_model=OrderOut)
async def cancel(order_id: uuid.UUID, body: ReasonIn, db: DB, user: ActiveUser, request: Request):
    return await _act(order_id, S.CANCELLED, db, user, request, body.reason)


@router.post("/orders/{order_id}/ready", response_model=OrderOut)
async def ready_for_pickup(order_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    """Seller (shop / user) prepared the item -> buyer gets an automatic chat message + notification."""
    return await _act(order_id, S.READY_FOR_PICKUP, db, user, request, must_be=st.SELLER)


@router.post("/orders/{order_id}/handover", response_model=OrderOut)
async def pickup_handover(order_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    return await _act(order_id, S.COMPLETED, db, user, request)


@router.post("/orders/{order_id}/confirm-received", response_model=OrderOut)
async def confirm_received(order_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    return await _act(order_id, S.COMPLETED, db, user, request, must_be=st.BUYER)


@router.post("/orders/{order_id}/dispute", response_model=OrderOut)
async def dispute(order_id: uuid.UUID, body: ReasonIn, db: DB, user: ActiveUser, request: Request):
    return await _act(order_id, S.DISPUTED, db, user, request, body.reason, st.BUYER)


# ------------------------------------------------------ courier selection
@router.get("/orders/{order_id}/offers", response_model=list[OfferOut])
async def list_offers(order_id: uuid.UUID, db: DB, user: ActiveUser):
    order = await svc.get_order(db, order_id)
    actor = svc.actor_for(order, user)
    if actor == st.COURIER:
        raise forbidden("not_allowed_for_actor")
    offers = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.order_id == order.id, DeliveryOffer.status != OfferStatus.WITHDRAWN).order_by(DeliveryOffer.fee))).scalars().all()
    out = []
    for o in offers:
        dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == o.courier_id))).scalar_one_or_none()
        u = (await db.execute(select(User).where(User.id == o.courier_id))).scalar_one()
        item = OfferOut.model_validate(o)
        item.courier_name = u.full_name.split()[0]
        item.courier_rating = dp.rating if dp else None
        item.courier_deliveries = dp.completed_count if dp else None
        out.append(item)
    return out


@router.post("/orders/{order_id}/offers/{offer_id}/select", response_model=OrderOut)
async def select_offer(order_id: uuid.UUID, offer_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    order = await svc.get_order(db, order_id)
    await svc.select_offer(db, order, user, offer_id)
    await audit(db, "order.offer_selected", user, "order", order.id, request, offer=offer_id)
    return order


@router.post("/orders/{order_id}/change-courier", response_model=OrderOut)
async def change_courier(order_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    order = await svc.get_order(db, order_id)
    await svc.change_courier(db, order, user)
    await audit(db, "order.courier_changed", user, "order", order.id, request)
    return order


@router.get("/payments/admin-accounts")
async def admin_payment_accounts(user: ActiveUser):
    """Where the buyer sends the payment (bKash/Nagad numbers owned by the platform)."""
    return get_settings().admin_payment_numbers


@router.get("/payments/methods", response_model=list[PaymentMethodOut])
async def payment_methods(user: ActiveUser):
    """Per wallet: pay through the provider's checkout (api) or send money and type the TrxID (manual)."""
    numbers = get_settings().admin_payment_numbers
    out = []
    for m in (PaymentMethod.BKASH, PaymentMethod.NAGAD):
        mode = channel_for(m).value
        out.append({"method": m, "mode": mode, "number": numbers.get(m.value) if mode == "manual" else None})
    return out


@router.post("/orders/{order_id}/gateway-payment", response_model=GatewayCheckoutOut, status_code=201)
async def start_gateway_payment(order_id: uuid.UUID, body: GatewayCheckoutIn, db: DB, user: ActiveUser, request: Request, idempotency_key: IdempotencyKey = None):
    """Start a provider checkout for the amount due; the browser goes to `redirect_url` to pay."""
    rec = await idem.begin(db, user.id, f"gateway-payment:{order_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    order = await svc.get_order(db, order_id)
    pay, url = await gateway.start_checkout(db, order, user, body.method)
    await audit(db, "payment.gateway_started", user, "order", order.id, request, payment=pay.id, amount=str(pay.amount))
    return idem.finish(rec, GatewayCheckoutOut(payment=PaymentOut.model_validate(pay), redirect_url=url), 201)


@router.post("/payments/{method}/return", response_model=PaymentOut)
async def gateway_return(method: PaymentMethod, body: GatewayReturnIn, db: DB, user: ActiveUser, request: Request):
    """The provider sent the buyer back. Naturally idempotent (a settled payment is returned unchanged), so a page
    reload is safe without an Idempotency-Key. Only the payer may complete their own payment."""
    p = await gateway.complete_from_return(db, user, method, body.payment_ref, body.status)
    await audit(db, "payment.gateway_return", user, "payment", p.id, request, status=p.status.value)
    return p


@router.post("/orders/{order_id}/gateway-payment/{payment_id}/cancel", response_model=PaymentOut)
async def cancel_gateway_payment(order_id: uuid.UUID, payment_id: uuid.UUID, db: DB, user: ActiveUser, request: Request):
    p = await gateway.cancel_checkout(db, order_id, user, payment_id)  # locks payment first, then the order
    await audit(db, "payment.gateway_cancelled", user, "payment", p.id, request, status=p.status.value)
    return p


@router.post("/orders/{order_id}/fee-payment", response_model=PaymentOut, status_code=201)
async def submit_fee_payment(order_id: uuid.UUID, body: FeePaymentIn, db: DB, user: ActiveUser, request: Request, idempotency_key: IdempotencyKey = None):
    """Buyer sends the delivery fee (+ item price for escrow orders) to the platform wallet and submits the TrxID."""
    rec = await idem.begin(db, user.id, f"fee-payment:{order_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    order = await svc.get_order(db, order_id)
    pay = await payments.submit_order_payment(db, order, user, body.method, body.sender_number, body.trx_id)
    await audit(db, "payment.submitted", user, "order", order.id, request, trx=pay.trx_id, amount=str(pay.amount))
    return idem.finish(rec, PaymentOut.model_validate(pay), 201)


@router.get("/orders/{order_id}/money", response_model=OrderMoneyOut)
async def order_money(order_id: uuid.UUID, db: DB, user: ActiveUser):
    order = await svc.get_order(db, order_id)
    actor = svc.actor_for(order, user)
    return await money_view.order_money(db, order, actor, user)


# -------------------------------------------------------------- wallet (couriers and sellers)
@router.get("/wallet", response_model=WalletOut, tags=["wallet"])
async def my_wallet(db: DB, user: ActiveUser):
    return await payouts.earnings(db, user)


@router.post("/wallet/payout-account", response_model=PayoutAccountOut, tags=["wallet"], dependencies=[Depends(RateLimit(10, 600, "wallet-payout-account"))])
async def set_payout_account(body: PayoutAccountIn, db: DB, user: ActiveUser, request: Request):
    acc = await payouts.set_payout_account(db, user, body.method, body.number, body.totp_code, request, body.verify_method)
    await audit(db, "wallet.payout_account_set", user, "user", user.id, request, method=acc.method.value)
    return {"method": acc.method, "number": payouts.mask(decrypt_str(acc.number_enc)), "confirmed_at": acc.confirmed_at}


# -------------------------------------------------------------- courier side
@router.get("/delivery/requests", response_model=list[CourierRequestOut], tags=["delivery"])
async def open_requests(db: DB, courier: CourierUser):
    """Orders waiting for offers, in areas I serve (pickup OR drop inside my service areas). Items and areas only:
    who is buying or selling is nobody's business until the buyer picks this courier."""
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()
    served: set[uuid.UUID] = set()
    for a in dp.service_area_ids:
        served.update(await area_with_descendants(db, uuid.UUID(a)))
    stmt = select(Order).where(
        Order.status == S.AWAITING_COURIER_SELECTION,
        Order.buyer_id != courier.id,
        Order.seller_id != courier.id,
        or_(Order.drop_area_id.in_(served), Order.pickup_area_id.in_(served)),
    ).order_by(Order.created_at).limit(100)
    return (await db.execute(stmt)).scalars().all()


@router.post("/delivery/requests/{order_id}/offer", response_model=OfferOut, status_code=201, tags=["delivery"])
async def make_offer(order_id: uuid.UUID, body: OfferIn, db: DB, courier: CourierUser):
    order = await svc.get_order(db, order_id)
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()
    latest = (await db.execute(select(DeliveryRule.version).where(DeliveryRule.is_active).order_by(DeliveryRule.version.desc()))).scalars().first()
    if latest and dp.rules_version_ack < latest:
        raise bad_request("rules_not_acknowledged", "Read and accept the latest delivery rules first")
    offer = await svc.create_offer(db, order, courier, body.fee, body.eta_minutes, body.note)
    await db.flush()
    return offer


@router.delete("/delivery/offers/{offer_id}", status_code=204, tags=["delivery"])
async def withdraw_offer(offer_id: uuid.UUID, db: DB, courier: CourierUser):
    offer = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.id == offer_id, DeliveryOffer.courier_id == courier.id))).scalar_one_or_none()
    if offer is None:
        raise not_found("offer_not_found")
    await svc.get_order(db, offer.order_id)  # the order row lock select_offer holds: no withdraw during a selection
    await db.refresh(offer)
    if offer.status != OfferStatus.OFFERED:
        raise bad_request("offer_locked")
    offer.status = OfferStatus.WITHDRAWN


@router.get("/delivery/my-jobs", response_model=list[OrderOut], tags=["delivery"])
async def my_jobs(db: DB, courier: CourierUser):
    return (await db.execute(select(Order).where(Order.courier_id == courier.id).order_by(Order.created_at.desc()).limit(100))).scalars().all()


@router.get("/delivery/my-payouts", response_model=list[PayoutOut], tags=["delivery"])
async def my_payouts(db: DB, courier: CourierUser):
    stmt = select(Payout).where(Payout.payee_id == courier.id, Payout.payee_kind == PayeeKind.COURIER).order_by(Payout.paid_at.desc())
    return (await db.execute(stmt)).scalars().all()


async def _courier_act(order_id: uuid.UUID, to: S, db, courier, request: Request):
    order = await svc.get_order(db, order_id)
    if order.courier_id != courier.id:
        raise forbidden("not_assigned_courier")
    await svc.apply_transition(db, order, to, st.COURIER, courier.id)
    await audit(db, f"order.{to.value}", courier, "order", order.id, request)
    return order


@router.post("/orders/{order_id}/courier/picked-up", response_model=OrderOut, tags=["delivery"])
async def picked_up(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request):
    return await _courier_act(order_id, S.PICKED_UP_BY_COURIER, db, courier, request)


@router.post("/orders/{order_id}/courier/out-for-delivery", response_model=OrderOut, tags=["delivery"])
async def out_for_delivery(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request):
    return await _courier_act(order_id, S.OUT_FOR_DELIVERY, db, courier, request)


@router.post("/orders/{order_id}/courier/delivered", response_model=OrderOut, tags=["delivery"])
async def delivered(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request):
    """Courier confirms delivery -> a PENDING payout is created for admin to release."""
    return await _courier_act(order_id, S.DELIVERED, db, courier, request)


# ------------------------------------------------- courier profile / rules
@router.get("/delivery/me", tags=["delivery"])
async def courier_me(db: DB, courier: CourierUser):
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()
    latest = (await db.execute(select(DeliveryRule).where(DeliveryRule.is_active).order_by(DeliveryRule.version.desc()))).scalars().first()
    return {
        "available": dp.available, "rating": dp.rating, "completed_count": dp.completed_count, "vehicle": dp.vehicle.value,
        "service_area_ids": dp.service_area_ids, "rules_version_ack": dp.rules_version_ack,
        "rules_version_current": latest.version if latest else 0,
    }


@router.post("/delivery/availability", tags=["delivery"])
async def set_availability(available: bool, db: DB, courier: CourierUser):
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()
    dp.available = available
    return {"available": dp.available}


@router.get("/delivery/rules", response_model=DeliveryRuleOut | None, tags=["delivery"])
async def current_rules(db: DB, courier: CourierUser):
    return (await db.execute(select(DeliveryRule).where(DeliveryRule.is_active).order_by(DeliveryRule.version.desc()))).scalars().first()


@router.post("/delivery/rules/ack", tags=["delivery"])
async def ack_rules(db: DB, courier: CourierUser):
    latest = (await db.execute(select(DeliveryRule).where(DeliveryRule.is_active).order_by(DeliveryRule.version.desc()))).scalars().first()
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()
    dp.rules_version_ack = latest.version if latest else 0
    return {"rules_version_ack": dp.rules_version_ack}
