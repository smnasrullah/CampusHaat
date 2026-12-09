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
