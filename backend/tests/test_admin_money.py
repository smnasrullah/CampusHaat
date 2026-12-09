"""Phase 23-4 part 2: the admin's money screens (payment queue, order detail, payout reversal, reconciliation)."""
from tests import helpers as h
from tests import money_flow as m


async def _queue(client, w) -> list[dict]:
    r = await client.get("/admin/payments", headers=w["admin"]["headers"])
    assert r.status_code == 200, r.text
    return r.json()


async def test_payment_queue_names_the_order_and_the_payer(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    await m.submit_payment(client, w, oid)
    order = (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()
    me = (await client.get("/me", headers=w["buyer"]["headers"])).json()
    [row] = await _queue(client, w)
    assert row["order_no"] == order["order_no"]
    assert row["payer_name"] == me["full_name"]
    assert row["earlier_rejections"] == []


async def test_payment_queue_lists_this_orders_earlier_rejections(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    first = await m.submit_payment(client, w, oid, trx_id="BKREJECT01")
    r = await client.post(f"/admin/payments/{first['id']}/reject", headers=h.ik(w["admin"]["headers"]), json={"reason": "TrxID not found"})
    assert r.status_code == 200, r.text
    await m.submit_payment(client, w, oid)
    [row] = await _queue(client, w)
    assert row["id"] != first["id"]
    assert [(x["trx_id"], x["reason"]) for x in row["earlier_rejections"]] == [("BKREJECT01", "TrxID not found")]
    assert row["earlier_rejections"][0]["at"]


async def test_payment_queue_costs_the_same_queries_for_one_or_three_rows(client, totp_clock, count_queries):
    w = await m.world(client, totp_clock)
    await m.submit_payment(client, w, await m.awaiting_payment(client, w))
    with count_queries() as one:
        assert len(await _queue(client, w)) == 1
    w["listing"] = await h.make_listing(client, w["seller"], await h.first_institution_id(), area_id=w["dhaka"])  # 2 in stock
    for _ in range(2):
        await m.submit_payment(client, w, await m.awaiting_payment(client, w))
    with count_queries() as three:
        assert len(await _queue(client, w)) == 3
    assert len(one) == len(three)


# ------------------------------------------------------------------ a dispute completed needs a reason
async def _disputed(client, w) -> str:
    oid, _ = await m.delivered(client, w, fee="40")
    r = await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "late"})
    assert r.status_code == 200, r.text
    return oid


async def test_completing_a_dispute_needs_a_reason(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await _disputed(client, w)
    url, hdr = f"/admin/orders/{oid}/resolve-dispute", w["admin"]["headers"]
    assert (await client.post(url, headers=h.ik(hdr))).status_code == 422
    assert (await client.post(url, headers=h.ik(hdr), json={"reason": "ok"})).status_code == 422
    r = await client.post(url, headers=h.ik(hdr), json={"reason": "Courier's photo shows the book was handed over"})
    assert r.status_code == 200 and r.json() == {"status": "completed"}

    import uuid

    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.models import AuditLog, OrderEvent
    async with SessionLocal() as db:
        note = (await db.execute(select(OrderEvent.note).where(OrderEvent.order_id == uuid.UUID(oid)).order_by(OrderEvent.created_at.desc()).limit(1))).scalar_one()
        meta = (await db.execute(select(AuditLog.meta).where(AuditLog.action == "admin.dispute_resolved", AuditLog.target_id == oid))).scalar_one()
    assert note == "dispute resolved: completed — Courier's photo shows the book was handed over"
    assert meta["reason"] == "Courier's photo shows the book was handed over"


async def test_an_admin_cannot_complete_a_dispute_on_their_own_order(client, totp_clock):
    import uuid

    from sqlalchemy import update

    from app.core.db import SessionLocal
    from app.models import Order
    w = await m.world(client, totp_clock)
    oid = await _disputed(client, w)
    async with SessionLocal() as db:  # admins cannot place orders through the API; make this one theirs directly
        await db.execute(update(Order).where(Order.id == uuid.UUID(oid)).values(buyer_id=uuid.UUID(w["admin"]["id"])))
        await db.commit()
    r = await client.post(f"/admin/orders/{oid}/resolve-dispute", headers=h.ik(w["admin"]["headers"]), json={"reason": "looks fine to me"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "cannot_decide_own_order"


# ------------------------------------------------------------------ one order's money story
async def test_order_detail_shows_payments_and_held_money(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, pay = await m.delivered(client, w, fee="60")
    r = await client.get(f"/admin/orders/{oid}", headers=w["admin"]["headers"])
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["order"]["id"] == oid and d["order"]["status"] == "delivered"
    assert [p["id"] for p in d["payments"]] == [pay["id"]]
    assert d["payments"][0]["payer_name"] and d["payments"][0]["order_no"] == d["order"]["order_no"]
    assert d["refunds"] == []
    assert d["held"] == "60.00"


async def test_order_detail_unknown_order_and_non_admin(client, totp_clock):
    import uuid
    w = await m.world(client, totp_clock)
    r = await client.get(f"/admin/orders/{uuid.uuid4()}", headers=w["admin"]["headers"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "order_not_found"
    oid = await m.awaiting_payment(client, w)
    assert (await client.get(f"/admin/orders/{oid}", headers=w["buyer"]["headers"])).status_code == 403
