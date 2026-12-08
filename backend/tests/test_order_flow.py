"""End-to-end money/state pipeline: delivery with courier offers, escrowed fee, payout; pickup flow; edge cases."""
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Order
from app.services import order_service
from tests import helpers as h


async def world(client, clock):
    admin = await h.make_admin(client, clock)
    inst = await h.first_institution_id()
    dhaka = await h.district_id(client, "Dhaka")
    seller, buyer = await h.register(client, clock), await h.register(client, clock)
    await h.verify_user(client, clock, admin, seller)
    await h.verify_user(client, clock, admin, buyer)
    courier = await h.make_courier(client, clock, admin, 1, ["Dhaka"])
    listing = await h.make_listing(client, seller, inst, area_id=dhaka)
    return admin, inst, dhaka, seller, buyer, courier, listing


async def place(client, buyer, listing, dhaka, fulfillment="delivery", qty=1):
    body = {"items": [{"listing_id": listing["id"], "quantity": qty}], "fulfillment": fulfillment, "item_payment_method": "cod"}
    if fulfillment == "delivery":
        body.update(drop_area_id=dhaka, drop_address="Flat 4B, Road 7, Dhanmondi")
    return await client.post("/orders", headers=buyer["headers"], json=body)


async def test_full_delivery_pipeline_with_admin_escrow(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    r = await place(client, buyer, listing, dhaka)
    assert r.status_code == 201, r.text
    oid = r.json()["id"]
    assert r.json()["status"] == "placed" and r.json()["items_total"] == "450.00"

    # stock is reserved
    assert (await client.get(f"/listings/{listing['id']}")).json()["quantity"] == 1

    # seller accepts -> courier bidding opens
    r = await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    assert r.json()["status"] == "awaiting_courier_selection"

    # courier sees the request and bids with his own fee + time
    reqs = (await client.get("/delivery/requests", headers=courier["headers"])).json()
    assert [o["id"] for o in reqs] == [oid]
    r = await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json={"fee": "60", "eta_minutes": 90, "note": "bike"})
    assert r.status_code == 201
    offer_id = r.json()["id"]

    # a second courier undercuts; buyer compares
    courier2 = await h.make_courier(client, totp_clock, admin, 2, ["Dhaka"])
    await client.post(f"/delivery/requests/{oid}/offer", headers=courier2["headers"], json={"fee": "45", "eta_minutes": 150})
    offers = (await client.get(f"/orders/{oid}/offers", headers=buyer["headers"])).json()
    assert [o["fee"] for o in offers] == ["45.00", "60.00"]  # sorted cheapest first

    # strangers and the seller cannot choose the courier; the buyer can
    assert (await client.post(f"/orders/{oid}/offers/{offer_id}/select", headers=seller["headers"])).status_code == 403
    r = await client.post(f"/orders/{oid}/offers/{offer_id}/select", headers=buyer["headers"])
    assert r.json()["status"] == "awaiting_fee_payment" and r.json()["delivery_fee"] == "60.00" and r.json()["courier_id"] == courier["id"]

    # buyer pays admin (bKash) and submits TrxID; courier cannot start before admin verifies
    assert (await client.post(f"/orders/{oid}/courier/picked-up", headers=courier["headers"])).status_code == 400
    r = await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(buyer["headers"]), json={"method": "bkash", "sender_number": "01712345678", "trx_id": "9ab3k2lm1x"})
    assert r.status_code == 201 and r.json()["amount"] == "60.00"
    # the same TrxID can't be reused
    assert (await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(buyer["headers"]), json={"method": "bkash", "sender_number": "01712345678", "trx_id": "9AB3K2LM1X"})).status_code == 400

    pays = (await client.get("/admin/payments", headers=admin["headers"])).json()
    assert len(pays) == 1
    assert (await client.post(f"/admin/payments/{pays[0]['id']}/verify", headers=h.ik(buyer["headers"]))).status_code == 403
    assert (await client.post(f"/admin/payments/{pays[0]['id']}/verify", headers=h.ik(admin["headers"]))).status_code == 200
    assert (await client.get(f"/orders/{oid}", headers=buyer["headers"])).json()["status"] == "courier_assigned"

    # courier does the job; wrong courier can't touch it
    assert (await client.post(f"/orders/{oid}/courier/picked-up", headers=courier2["headers"])).status_code == 403
    for step in ("picked-up", "out-for-delivery", "delivered"):
        r = await client.post(f"/orders/{oid}/courier/{step}", headers=courier["headers"], json=h.proof(step))
        assert r.status_code == 200, r.text
    assert r.json()["status"] == "delivered"

    # delivered is not enough: the fee stays held until the buyer confirms (or the dispute window passes)
    assert (await client.get("/wallet", headers=courier["headers"])).json()["courier_balance"] == "0.00"
    assert (await client.get("/admin/payouts/due", headers=admin["headers"])).json() == []

    # buyer confirms receipt -> the fee becomes the courier's payable balance; then both sides can rate
    assert (await client.post(f"/orders/{oid}/confirm-received", headers=buyer["headers"])).json()["status"] == "completed"
    assert (await client.get("/wallet", headers=courier["headers"])).json()["courier_balance"] == "60.00"
    assert (await client.get(f"/orders/{oid}/money", headers=courier["headers"])).json()["my_earning"] == "60.00"
    r = await client.post("/reviews", headers=buyer["headers"], json={"context": "delivery", "context_id": oid, "rating": 5, "comment": "fast"})
    assert r.status_code == 201
    assert (await client.post("/reviews", headers=buyer["headers"], json={"context": "delivery", "context_id": oid, "rating": 1})).status_code == 400  # one review per context
    r = await client.post("/reviews", headers=buyer["headers"], json={"context": "order", "context_id": oid, "rating": 4})
    assert r.status_code == 201
    me = (await client.get("/me", headers=seller["headers"])).json()
    assert me["rating_as_seller"] == 4.0

    # timeline is complete and ordered
    events = (await client.get(f"/orders/{oid}", headers=buyer["headers"])).json()["events"]
    assert [e["to_status"] for e in events][0] == "placed" and events[-1]["to_status"] == "completed"


async def test_pickup_flow_shop_prepares_and_buyer_is_notified(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka, fulfillment="pickup")).json()["id"]
    assert (await client.post(f"/orders/{oid}/ready", headers=seller["headers"])).status_code == 400  # must accept first
    assert (await client.post(f"/orders/{oid}/accept", headers=seller["headers"])).json()["status"] == "seller_accepted"
    assert (await client.post(f"/orders/{oid}/ready", headers=buyer["headers"])).status_code == 403
    assert (await client.post(f"/orders/{oid}/ready", headers=seller["headers"])).json()["status"] == "ready_for_pickup"
    notes = (await client.get("/notifications", headers=buyer["headers"])).json()
    assert any(n["type"] == "order_status" and n["payload"]["status"] == "ready_for_pickup" for n in notes)
    convs = (await client.get("/conversations", headers=buyer["headers"])).json()
    msgs = (await client.get(f"/conversations/{convs[0]['id']}/messages", headers=buyer["headers"])).json()
    assert any("ready for pickup" in m["body"] for m in msgs if m["is_system"])
    assert (await client.post(f"/orders/{oid}/handover", headers=buyer["headers"])).json()["status"] == "completed"
    assert (await client.get("/delivery/requests", headers=courier["headers"])).json() == []  # pickup never reaches couriers


async def test_cancel_and_reject_restock(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka, qty=2)).json()["id"]
    assert (await client.get(f"/listings/{listing['id']}")).json()["status"] == "sold"
    assert (await client.post("/orders", headers=buyer["headers"], json={"items": [{"listing_id": listing["id"]}], "fulfillment": "pickup", "item_payment_method": "cod"})).status_code == 400
    assert (await client.post(f"/orders/{oid}/reject", headers=seller["headers"], json={"reason": "sold elsewhere"})).json()["status"] == "seller_rejected"
    g = (await client.get(f"/listings/{listing['id']}")).json()
    assert g["quantity"] == 2 and g["status"] == "active"


async def test_business_rule_guards(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    # can't buy your own item
    assert (await place(client, seller, listing, dhaka)).status_code == 400
    # delivery needs an address
    r = await client.post("/orders", headers=buyer["headers"], json={"items": [{"listing_id": listing["id"]}], "fulfillment": "delivery", "item_payment_method": "cod"})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "drop_address_required"
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    # offers only after the seller accepts
    assert (await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json={"fee": "50", "eta_minutes": 60})).status_code == 400
    # outsiders cannot even read the order
    outsider = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, outsider)
    assert (await client.get(f"/orders/{oid}", headers=outsider["headers"])).status_code == 403
    # an unapproved (pending) courier role cannot see requests
    c = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, c)
    d = await h.district_id(client, "Dhaka")
    await client.post("/delivery/apply", headers=c["headers"], json={"vehicle": "bicycle", "base_area_id": d, "address": "Somewhere 12, Dhaka", "service_area_ids": [d]})
    assert (await client.get("/delivery/requests", headers=c["headers"])).status_code == 403


async def test_courier_outside_service_area_does_not_see_request(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    sylhet_courier = await h.make_courier(client, totp_clock, admin, 3, ["Sylhet"])
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    assert (await client.get("/delivery/requests", headers=sylhet_courier["headers"])).json() == []
    assert len((await client.get("/delivery/requests", headers=courier["headers"])).json()) == 1


async def test_auto_complete_after_silence_releases_the_fee(client, totp_clock):
    from datetime import timedelta

    from app.models.base import utcnow

    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    offer = (await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json={"fee": "50", "eta_minutes": 60})).json()
    await client.post(f"/orders/{oid}/offers/{offer['id']}/select", headers=buyer["headers"])
    r = await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(buyer["headers"]), json={"method": "bkash", "sender_number": "01712345678", "trx_id": "BKTRX0002"})
    assert r.status_code == 201, r.text
    pid = (await client.get("/admin/payments", headers=admin["headers"])).json()[0]["id"]
    assert (await client.post(f"/admin/payments/{pid}/verify", headers=h.ik(admin["headers"]))).status_code == 200
    for step in ("picked-up", "out-for-delivery", "delivered"):
        await client.post(f"/orders/{oid}/courier/{step}", headers=courier["headers"], json=h.proof(step))
    async with SessionLocal() as db:
        assert await order_service.auto_complete_delivered(db) == 0  # too early
        o = (await db.execute(select(Order))).scalars().one()
        o.delivered_at = utcnow() - timedelta(hours=73)
        await db.commit()
        assert await order_service.auto_complete_delivered(db) == 1
        await db.commit()
    assert (await client.get(f"/orders/{oid}", headers=buyer["headers"])).json()["status"] == "completed"
    assert (await client.get("/wallet", headers=courier["headers"])).json()["courier_balance"] == "50.00"


async def test_courier_must_accept_current_rules_before_bidding(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    rules = {"title_en": "Delivery rules", "title_bn": "ডেলিভারি নিয়ম", "body_en": "Be on time. Never open parcels.", "body_bn": "সময়মতো পৌঁছান। পার্সেল খুলবেন না।"}
    assert (await client.post("/admin/delivery-rules", headers=buyer["headers"], json=rules)).status_code == 403
    assert (await client.post("/admin/delivery-rules", headers=admin["headers"], json=rules)).json() == {"version": 1}
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    bid = {"fee": "50", "eta_minutes": 60}
    r = await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json=bid)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "rules_not_acknowledged"
    assert (await client.get("/delivery/rules", headers=courier["headers"])).json()["title_bn"] == "ডেলিভারি নিয়ম"
    assert (await client.post("/delivery/rules/ack", headers=courier["headers"])).json() == {"rules_version_ack": 1}
    r = await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json=bid)
    assert r.status_code == 201
    offers = (await client.get(f"/orders/{oid}/offers", headers=buyer["headers"])).json()
    assert offers[0]["courier_name"] == "Test" and offers[0]["courier_deliveries"] == 0  # first name only, never the full identity
