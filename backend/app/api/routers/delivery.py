"""The courier's endpoints (HTTP only; the rules live in services.courier and services.order_service)."""
import uuid

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import or_, select

from app.core.deps import DB, CourierUser, audit
from app.core.errors import bad_request, forbidden, not_found
from app.core.ratelimit import check_limit
from app.models import DeliveryOffer, Order, Payout, User
from app.models.enums import OfferStatus, OrderStatus as S, PayeeKind
from app.schemas.api import AddressOut, CourierEarningsOut, CourierMeOut, CourierProfileIn, CourierRequestOut, DeliveredIn, DeliveryRuleOut, MyOfferRowOut, OfferIn, OfferOut, OrderOut, PayoutOut
from app.services import courier as courier_service
from app.services import courier_earnings
from app.services import order_service as svc
from app.services import order_state as st

router = APIRouter(tags=["delivery"])


def limit(scope: str, times: int = 30, seconds: int = 60):
    """Per courier account, not per address: couriers share mobile carrier addresses."""

    async def dep(courier: CourierUser) -> None:
        await check_limit(f"courier_{scope}", courier.id.hex, times, seconds)

    return Depends(dep)


@router.get("/delivery/requests", response_model=list[CourierRequestOut], dependencies=[limit("requests", 120)])
async def open_requests(db: DB, courier: CourierUser):
    """Orders waiting for offers, in areas I serve (pickup OR drop inside my service areas). Items and areas only:
    who is buying or selling is nobody's business until the buyer picks this courier."""
    dp = await courier_service.profile(db, courier)
    if not courier_service.on_duty(dp):
        return []
    served = await courier_service.served_areas(db, dp)
    stmt = select(Order).where(
        Order.status == S.AWAITING_COURIER_SELECTION,
        Order.buyer_id != courier.id,
        Order.seller_id != courier.id,
        or_(Order.drop_area_id.in_(served), Order.pickup_area_id.in_(served)),
    ).order_by(Order.created_at).limit(100)
    return await courier_service.requests_out(db, courier, list((await db.execute(stmt)).scalars()))


@router.get("/delivery/offers", response_model=list[MyOfferRowOut], dependencies=[limit("offers_read", 120)])
async def my_offers(db: DB, courier: CourierUser):
    return await courier_service.my_offers(db, courier)


@router.post("/delivery/requests/{order_id}/offer", response_model=OfferOut, status_code=201, dependencies=[limit("offer")])
async def make_offer(order_id: uuid.UUID, body: OfferIn, db: DB, courier: CourierUser):
    order = await svc.get_order(db, order_id)
    dp = await courier_service.profile(db, courier)
    await courier_service.require_served(db, dp, order)
    if not courier_service.on_duty(dp):
        raise bad_request("courier_unavailable", "Switch yourself available (and check your working hours) to send offers")
    rules = await courier_service.current_rules(db)
    if rules and dp.rules_version_ack < rules.version:
        raise bad_request("rules_not_acknowledged", "Read and accept the latest delivery rules first")
    offer = await svc.create_offer(db, order, courier, body.fee, body.eta_minutes, body.note)
    courier_service.touch(dp)
    await db.flush()
    return offer


@router.delete("/delivery/offers/{offer_id}", status_code=204, dependencies=[limit("offer")])
async def withdraw_offer(offer_id: uuid.UUID, db: DB, courier: CourierUser):
    offer = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.id == offer_id, DeliveryOffer.courier_id == courier.id))).scalar_one_or_none()
    if offer is None:
        raise not_found("offer_not_found")
    await svc.get_order(db, offer.order_id)  # the order row lock select_offer holds: no withdraw during a selection
    await db.refresh(offer)
    if offer.status != OfferStatus.OFFERED:
        raise bad_request("offer_locked")
    offer.status = OfferStatus.WITHDRAWN
    courier_service.touch(await courier_service.profile(db, courier))


@router.get("/delivery/my-jobs", response_model=list[OrderOut], dependencies=[limit("jobs_read", 120)])
async def my_jobs(db: DB, courier: CourierUser):
    rows = (await db.execute(select(Order).where(Order.courier_id == courier.id).order_by(Order.created_at.desc()).limit(100))).scalars()
    return [courier_service.order_out(o, courier) for o in rows]


@router.get("/delivery/jobs/{order_id}/address", response_model=AddressOut, dependencies=[limit("address")])
async def job_address(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request, response: Response):
    """The one place the delivery address is ever decrypted for a courier. Every read is audited (never the text)."""
    order = await svc.get_order(db, order_id)
    address = courier_service.delivery_address(order, courier)
    await audit(db, "order.address_viewed", courier, "order", order.id, request)
    response.headers["Cache-Control"] = "no-store"
    return AddressOut(address=address)


@router.get("/delivery/my-payouts", response_model=list[PayoutOut], dependencies=[limit("payouts_read", 60)])
async def my_payouts(db: DB, courier: CourierUser):
    stmt = select(Payout).where(Payout.payee_id == courier.id, Payout.payee_kind == PayeeKind.COURIER).order_by(Payout.paid_at.desc())
    return (await db.execute(stmt)).scalars().all()


@router.get("/delivery/earnings", response_model=CourierEarningsOut, dependencies=[limit("earnings", 60)])
async def earnings(db: DB, courier: CourierUser):
    return await courier_earnings.summary(db, courier)


@router.get("/delivery/earnings.csv", response_class=Response, dependencies=[limit("earnings_csv", 10)])
async def earnings_csv(db: DB, courier: CourierUser):
    body = courier_earnings.to_csv(await courier_earnings.summary(db, courier))
    return Response(body, media_type="text/csv; charset=utf-8", headers={"Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="campushaat-earnings.csv"'})


async def _courier_act(order_id: uuid.UUID, to: S, db, courier: User, request: Request, proof: DeliveredIn | None = None) -> OrderOut:
    order = await svc.get_order(db, order_id)
    if order.courier_id != courier.id:
        raise forbidden("not_assigned_courier")
    note = None
    if to == S.DELIVERED:
        st.check_transition(order.status, to, st.COURIER, order.fulfillment)  # a wrong step must not use up a code try
        note = await courier_service.handoff_note(order, proof)
    await svc.apply_transition(db, order, to, st.COURIER, courier.id, note)
    courier_service.touch(await courier_service.profile(db, courier))
    await audit(db, f"order.{to.value}", courier, "order", order.id, request)
    await db.flush()
    return courier_service.order_out(order, courier)


@router.post("/orders/{order_id}/courier/picked-up", response_model=OrderOut, dependencies=[limit("step")])
async def picked_up(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request):
    return await _courier_act(order_id, S.PICKED_UP_BY_COURIER, db, courier, request)


@router.post("/orders/{order_id}/courier/out-for-delivery", response_model=OrderOut, dependencies=[limit("step")])
async def out_for_delivery(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request):
    return await _courier_act(order_id, S.OUT_FOR_DELIVERY, db, courier, request)


@router.post("/orders/{order_id}/courier/delivered", response_model=OrderOut, dependencies=[limit("step")])
async def delivered(order_id: uuid.UUID, db: DB, courier: CourierUser, request: Request, body: DeliveredIn | None = None):
    """Courier confirms delivery with the buyer's code (or why not); the fee becomes payable when the order completes."""
    return await _courier_act(order_id, S.DELIVERED, db, courier, request, body)


# ------------------------------------------------- courier profile / rules
async def _me(db, courier: User) -> CourierMeOut:
    dp = await courier_service.profile(db, courier)
    rules = await courier_service.current_rules(db)
    return CourierMeOut(
        available=dp.available, on_duty=courier_service.on_duty(dp), rating=dp.rating, completed_count=dp.completed_count,
        vehicle=dp.vehicle.value, base_area_id=dp.base_area_id, service_area_ids=dp.service_area_ids,
        work_days=dp.work_days or [], work_start=dp.work_start, work_end=dp.work_end,
        rules_version_ack=dp.rules_version_ack, rules_version_current=rules.version if rules else 0,
    )


@router.get("/delivery/me", response_model=CourierMeOut, dependencies=[limit("me", 120)])
async def courier_me(db: DB, courier: CourierUser):
    return await _me(db, courier)


@router.patch("/delivery/profile", response_model=CourierMeOut, dependencies=[limit("profile", 20)])
async def update_profile(body: CourierProfileIn, db: DB, courier: CourierUser, request: Request):
    changed = await courier_service.update_profile(db, await courier_service.profile(db, courier), body)
    await audit(db, "delivery.profile_updated", courier, "user", courier.id, request, fields=changed)
    await db.flush()
    return await _me(db, courier)


@router.post("/delivery/availability", dependencies=[limit("availability")])
async def set_availability(available: bool, db: DB, courier: CourierUser):
    dp = await courier_service.profile(db, courier)
    dp.available = available
    courier_service.touch(dp)
    return {"available": dp.available}


@router.get("/delivery/rules", response_model=DeliveryRuleOut | None, dependencies=[limit("rules_read", 60)])
async def current_rules(db: DB, courier: CourierUser):
    return await courier_service.current_rules(db)


@router.post("/delivery/rules/ack", dependencies=[limit("ack")])
async def ack_rules(db: DB, courier: CourierUser):
    rules = await courier_service.current_rules(db)
    dp = await courier_service.profile(db, courier)
    dp.rules_version_ack = rules.version if rules else 0
    courier_service.touch(dp)
    return {"rules_version_ack": dp.rules_version_ack}
