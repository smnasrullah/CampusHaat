"""Phase 23-2, the courier's own account: what a courier can see and do, and nothing more (docs/SECURITY-AUDIT-DELIVERY.md)."""
from tests import helpers as h
from tests import money_flow as mf

ADDRESS = "Flat 4B, Road 7, Dhanmondi"  # what money_flow.open_for_offers orders to


async def _other_courier(client, clock, w, districts=("Dhaka",)):
    return await h.make_courier(client, clock, w["admin"], 2, list(districts))


def _bid(fee: str = "60") -> dict:
    return {"fee": fee, "eta_minutes": 60}


# ------------------------------------------------------------ delivery address
async def test_the_assigned_courier_reads_the_address_only_while_the_job_runs(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    oid = await mf.awaiting_payment(client, w)
    url = f"/delivery/jobs/{oid}/address"
    r = await client.get(url, headers=c)
    assert (r.status_code, r.json()["detail"]["code"]) == (409, "address_not_available")  # selected, not yet paid
    pay = await mf.submit_payment(client, w, oid)
    await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))
    for step in ("picked-up", "out-for-delivery", "delivered"):
        r = await client.get(url, headers=c)
        assert r.status_code == 200 and r.json() == {"address": ADDRESS}, r.text
        assert r.headers["cache-control"] == "no-store"
        await client.post(f"/orders/{oid}/courier/{step}", headers=c, json=h.proof(step))
    assert (await client.get(url, headers=c)).status_code == 409  # delivered: no longer needed
    log = (await client.get("/admin/audit-logs", headers=w["admin"]["headers"], params={"action": "order.address_viewed"})).text
    assert "order.address_viewed" in log and ADDRESS not in log


async def test_nobody_else_reads_the_address(client, totp_clock):
    w = await mf.world(client, totp_clock)
    oid, _ = await mf.paid(client, w)
    other = await _other_courier(client, totp_clock, w)
    url = f"/delivery/jobs/{oid}/address"
    r = await client.get(url, headers=other["headers"])
    assert (r.status_code, r.json()["detail"]["code"]) == (404, "order_not_found")
    for who in ("buyer", "seller", "admin"):
        assert (await client.get(url, headers=w[who]["headers"])).status_code == 403
    assert (await client.get(url)).status_code == 401
    for who in ("buyer", "seller", "courier"):  # and it is in no order answer
        assert ADDRESS not in (await client.get(f"/orders/{oid}", headers=w[who]["headers"])).text


# ------------------------------------------------------------ what an order tells a courier
async def test_a_courier_never_reads_other_peoples_notes(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    body = {"items": [{"listing_id": w["listing"]["id"], "quantity": 1}], "fulfillment": "delivery", "item_payment_method": "cod",
            "drop_area_id": w["dhaka"], "drop_address": ADDRESS, "note": "ring twice, flat of Rahim"}
    oid = (await client.post("/orders", headers=w["buyer"]["headers"], json=body)).json()["id"]
    await client.post(f"/orders/{oid}/accept", headers=w["seller"]["headers"])
    off = await mf.offer(client, w, oid, "60")
    await client.post(f"/orders/{oid}/offers/{off}/select", headers=w["buyer"]["headers"])

    async def seen():
        one = (await client.get(f"/orders/{oid}", headers=c)).json()
        jobs = (await client.get("/delivery/my-jobs", headers=c)).json()
        listed = (await client.get("/orders", headers=c, params={"as": "courier"})).json()
        return [one, *jobs, *listed]

    assert all(o["buyer_note"] is None for o in await seen())  # selected but unpaid
    pay = await mf.submit_payment(client, w, oid)
    await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))
    assert all(o["buyer_note"] == "ring twice, flat of Rahim" for o in await seen())  # assigned: the job needs it
    for step in ("picked-up", "out-for-delivery", "delivered"):
        r = await client.post(f"/orders/{oid}/courier/{step}", headers=c, json=h.proof(step))
        assert r.status_code == 200, r.text
    await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "the box was open"})
    assert all("the box was open" not in str(o["events"]) for o in await seen())
    buyer_view = (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()
    assert "the box was open" in str(buyer_view["events"]) and buyer_view["buyer_note"] == "ring twice, flat of Rahim"


# ------------------------------------------------------------ offers
async def test_no_offer_outside_my_service_areas(client, totp_clock):
    w = await mf.world(client, totp_clock)
    far = await _other_courier(client, totp_clock, w, ("Sylhet",))
    oid = await mf.open_for_offers(client, w)
    r = await client.post(f"/delivery/requests/{oid}/offer", headers=far["headers"], json=_bid())
    assert (r.status_code, r.json()["detail"]["code"]) == (404, "order_not_found")


async def test_another_couriers_offer_cannot_be_withdrawn_and_a_selected_one_is_locked(client, totp_clock):
    w = await mf.world(client, totp_clock)
    other = await _other_courier(client, totp_clock, w)
    oid = await mf.open_for_offers(client, w)
    off = await mf.offer(client, w, oid, "60")
    assert (await client.delete(f"/delivery/offers/{off}", headers=other["headers"])).status_code == 404
    await client.post(f"/orders/{oid}/offers/{off}/select", headers=w["buyer"]["headers"])
    r = await client.delete(f"/delivery/offers/{off}", headers=w["courier"]["headers"])
    assert r.json()["detail"]["code"] == "offer_locked"
    r = await client.post(f"/delivery/requests/{oid}/offer", headers=w["courier"]["headers"], json=_bid("90"))
    assert r.status_code == 400


async def test_only_the_assigned_courier_moves_the_order(client, totp_clock):
    w = await mf.world(client, totp_clock)
    other = await _other_courier(client, totp_clock, w)
    oid, _ = await mf.paid(client, w)
    r = await client.post(f"/orders/{oid}/courier/picked-up", headers=other["headers"])
    assert (r.status_code, r.json()["detail"]["code"]) == (403, "not_assigned_courier")


async def test_courier_writes_are_rate_limited(client, totp_clock, settings):
    w = await mf.world(client, totp_clock)
    settings(rate_limit_enabled=True)
    codes = [(await client.post("/delivery/rules/ack", headers=w["courier"]["headers"])).status_code for _ in range(31)]
    assert codes[0] == 200 and codes[-1] == 429


async def test_every_courier_read_is_rate_limited_too(client, totp_clock, settings):
    w = await mf.world(client, totp_clock)
    settings(rate_limit_enabled=True)
    for path, allowed in (("/delivery/me", 120), ("/delivery/my-jobs", 120), ("/delivery/my-payouts", 60), ("/delivery/rules", 60)):
        codes = [(await client.get(path, headers=w["courier"]["headers"])).status_code for _ in range(allowed + 1)]
        assert codes[0] == 200 and codes[-1] == 429, path


# ------------------------------------------------------------ onboarding
async def test_a_rejected_application_shows_the_admins_reason_and_a_reopened_courier_may_resubmit(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    c = await h.register(client, totp_clock, account_type="delivery")
    kyc = (await h.submit_kyc(client, c, "1990000000001")).json()["id"]
    await client.post(f"/admin/kyc/{kyc}/approve", headers=admin["headers"])
    assert (await client.get("/kyc/status", headers=c["headers"])).json()["approval_reason"] is None
    await client.post(f"/admin/applications/{c['id']}/reject", headers=admin["headers"], json={"reason": "Base area is unclear"})
    assert (await client.get("/kyc/status", headers=c["headers"])).json()["approval_reason"] == "Base area is unclear"

    d = await h.register(client, totp_clock, account_type="delivery")
    kyc = (await h.submit_kyc(client, d, "1990000000002")).json()["id"]
    await client.post(f"/admin/kyc/{kyc}/reject", headers=admin["headers"], json={"reason": "Photo is blurred"})
    r = await client.post("/auth/login", json={"identifier": d["email"], "password": h.PASSWORD, "account_type": "delivery"})
    assert r.json()["detail"] == {"code": "account_closed", "message": "NID rejected: Photo is blurred"}
    wrong = await client.post("/auth/login", json={"identifier": d["email"], "password": "not-the-password-1A", "account_type": "delivery"})
    assert "blurred" not in wrong.text  # the reason only after the password
    await client.post(f"/admin/users/{d['id']}/reopen", headers=admin["headers"])
    await h.login(client, totp_clock, d)
    status = (await client.get("/kyc/status", headers=d["headers"])).json()
    assert (status["account_status"], status["kyc_status"], status["reject_reason"]) == ("pending_kyc", "rejected", "Photo is blurred")
    assert (await h.submit_kyc(client, d, "1990000000002")).status_code == 201


# ------------------------------------------------------------ availability, hours, profile
async def _off(client, c):
    assert (await client.post("/delivery/availability", headers=c["headers"], params={"available": False})).status_code == 200


async def test_off_means_no_requests_and_no_offers_but_running_jobs_go_on(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    oid, _ = await mf.paid(client, w)
    other = await mf.open_for_offers(client, w)
    await _off(client, w["courier"])
    assert (await client.get("/delivery/requests", headers=c)).json() == []
    r = await client.post(f"/delivery/requests/{other}/offer", headers=c, json=_bid())
    assert r.json()["detail"]["code"] == "courier_unavailable"
    assert (await client.post(f"/orders/{oid}/courier/picked-up", headers=c)).status_code == 200


def test_working_hours_in_bangladesh_time_also_across_midnight():
    from datetime import UTC, datetime

    from app.models import DeliveryProfile
    from app.services import courier

    def on(start, end, days, at_utc):
        dp = DeliveryProfile(available=True, work_start=start, work_end=end, work_days=days)
        return courier.on_duty(dp, datetime.fromisoformat(at_utc).replace(tzinfo=UTC))

    # 2026-12-07 is a Monday (day 0). Bangladesh is UTC+6.
    assert on(None, None, [], "2026-12-07T01:00")  # no hours set: always
    assert on("09:00", "18:00", [], "2026-12-07T03:00")  # 09:00 local, start included
    assert not on("09:00", "18:00", [], "2026-12-07T12:00")  # 18:00 local, end excluded
    assert not on("09:00", "18:00", [1], "2026-12-07T05:00")  # Tuesdays only
    assert on("22:00", "02:00", [0], "2026-12-07T16:30")  # Monday 22:30
    assert on("22:00", "02:00", [0], "2026-12-07T19:00")  # Tuesday 01:00 belongs to Monday's shift
    assert not on("22:00", "02:00", [0], "2026-12-06T19:00")  # Monday 01:00 is Sunday's shift
    assert not courier.on_duty(DeliveryProfile(available=False, work_days=[]))


async def test_a_courier_edits_vehicle_areas_and_hours(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    sylhet = await h.district_id(client, "Sylhet")
    await mf.open_for_offers(client, w)
    assert len((await client.get("/delivery/requests", headers=c)).json()) == 1
    r = await client.patch("/delivery/profile", headers=c, json={"vehicle": "bicycle", "service_area_ids": [sylhet], "work_days": [4, 0, 4], "work_start": "00:00", "work_end": "23:59"})
    assert r.status_code == 200, r.text
    me = r.json()
    assert (me["vehicle"], me["service_area_ids"], me["work_days"], me["work_start"]) == ("bicycle", [sylhet], [0, 4], "00:00")
    assert (await client.get("/delivery/requests", headers=c)).json() == []
    for bad in ({"service_area_ids": []}, {"service_area_ids": ["00000000-0000-0000-0000-000000000000"]}, {"work_start": "09:00"}, {"work_start": "9", "work_end": "10:00"},
                {"work_start": "09:00", "work_end": "09:00"}, {"work_days": [7]}, {"address": "elsewhere"}):
        assert (await client.patch("/delivery/profile", headers=c, json=bad)).status_code in (400, 422), bad
    r = await client.patch("/delivery/profile", headers=c, json={"work_start": None, "work_end": None})
    assert r.json()["work_start"] is None
    assert (await client.patch("/delivery/profile", headers=w["buyer"]["headers"], json={"vehicle": "van"})).status_code == 403


async def test_idle_couriers_are_switched_off_but_never_mid_job(client, totp_clock):
    from datetime import timedelta

    from sqlalchemy import update

    from app.core.db import SessionLocal
    from app.models import DeliveryProfile
    from app.models.base import utcnow
    from app.services import courier

    w = await mf.world(client, totp_clock)
    busy = w["courier"]
    idle = await _other_courier(client, totp_clock, w)
    await mf.paid(client, w)

    async def age(hours: int):
        async with SessionLocal() as db:
            await db.execute(update(DeliveryProfile).values(last_active_at=utcnow() - timedelta(hours=hours)))
            await db.commit()

    async def sweep() -> int:
        async with SessionLocal() as db:
            return await courier.switch_off_idle(db)

    await age(3)
    assert await sweep() == 0
    await age(5)
    assert await sweep() == 1
    assert await sweep() == 0  # idempotent
    assert (await client.get("/delivery/me", headers=idle["headers"])).json()["available"] is False
    assert (await client.get("/delivery/me", headers=busy["headers"])).json()["available"] is True
    kinds = [n["type"] for n in (await client.get("/notifications", headers=idle["headers"])).json()]
    assert "courier_auto_off" in kinds


# ------------------------------------------------------------ requests and my offers
async def test_a_request_shows_my_offer_and_nothing_about_anyone_else(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    other = await _other_courier(client, totp_clock, w)
    oid = await mf.open_for_offers(client, w)
    await mf.offer(client, w, oid, "45", other)
    (row,) = (await client.get("/delivery/requests", headers=c)).json()
    assert row["my_offer"] is None and row["fee_hint"] is None and row["categories"] == []
    await mf.offer(client, w, oid, "60")
    (row,) = (await client.get("/delivery/requests", headers=c)).json()
    assert (row["my_offer"]["fee"], row["my_offer"]["state"]) == ("60.00", "sent")
    assert "45.00" not in str(row) and not {"buyer_id", "seller_id", "buyer_note", "events"} & row.keys()
    assert "listing_id" not in str(row)


async def test_my_offers_follow_the_orders(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c, o = w["courier"]["headers"], (await _other_courier(client, totp_clock, w))
    picked = await mf.open_for_offers(client, w)
    lost = await mf.open_for_offers(client, w)  # the listing holds two: cancelling gives stock back
    mine_picked = await mf.offer(client, w, picked, "60")
    await mf.offer(client, w, lost, "61")
    theirs = await mf.offer(client, w, lost, "40", o)
    await client.post(f"/orders/{picked}/offers/{mine_picked}/select", headers=w["buyer"]["headers"])
    await client.post(f"/orders/{lost}/offers/{theirs}/select", headers=w["buyer"]["headers"])

    def states(rows):
        return {r["order_id"]: r["state"] for r in rows}

    assert states((await client.get("/delivery/offers", headers=c)).json()) == {picked: "selected", lost: "not_picked"}
    await client.post(f"/orders/{lost}/cancel", headers=w["buyer"]["headers"], json={"reason": None})
    again = await mf.open_for_offers(client, w)
    off = await mf.offer(client, w, again, "62")
    assert states((await client.get("/delivery/offers", headers=c)).json())[again] == "sent"
    await client.delete(f"/delivery/offers/{off}", headers=c)
    rows = (await client.get("/delivery/offers", headers=c)).json()
    assert states(rows) == {picked: "selected", lost: "closed", again: "withdrawn"}
    assert all(r["items"] and r["order_no"] and "buyer_id" not in r for r in rows)
    assert states((await client.get("/delivery/offers", headers=o["headers"])).json()) == {lost: "closed"}  # only their own
    assert (await client.get("/delivery/offers", headers=w["buyer"]["headers"])).status_code == 403


async def test_the_fee_hint_needs_five_real_deliveries_between_the_same_areas(client, totp_clock):
    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.models import Order
    from app.models.enums import OrderStatus
    from app.services import courier

    w = await mf.world(client, totp_clock)
    done = await mf.completed(client, w, fee="50")
    async with SessionLocal() as db:
        first = (await db.execute(select(Order))).scalar_one()
        assert str(first.id) == done

        def copy(fee: int) -> Order:
            return Order(order_no=f"CH-HINT{fee:04d}", buyer_id=first.buyer_id, seller_id=first.seller_id, status=OrderStatus.COMPLETED, fulfillment=first.fulfillment,
                         item_payment_method=first.item_payment_method, items_total=first.items_total, delivery_fee=fee,
                         pickup_area_id=first.pickup_area_id, drop_area_id=first.drop_area_id)

        db.add_all([copy(f) for f in (40, 60, 70)])
        await db.flush()
        assert await courier.fee_hints(db, [first]) == {}  # four is not enough
        db.add(copy(500))
        await db.flush()
        assert await courier.fee_hints(db, [first]) == {(first.pickup_area_id, first.drop_area_id): (50, 70)}  # the middle half: one odd fee does not show
        await db.rollback()


# ------------------------------------------------------------ proof of handoff
async def _at_the_door(client, w) -> str:
    oid, _ = await mf.paid(client, w)
    for step in ("picked-up", "out-for-delivery"):
        assert (await client.post(f"/orders/{oid}/courier/{step}", headers=w["courier"]["headers"])).status_code == 200
    return oid


async def _code(client, w, oid: str) -> str:
    r = await client.get(f"/orders/{oid}/handoff-code", headers=w["buyer"]["headers"])
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store", r.text
    return r.json()["code"]


def _wrong(code: str) -> str:
    return f"{(int(code) + 1) % 10000:04d}"


async def test_the_buyer_alone_holds_the_code_and_the_right_one_delivers(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    oid = await mf.awaiting_payment(client, w)
    url = f"/orders/{oid}/handoff-code"
    assert (await client.get(url, headers=w["buyer"]["headers"])).json()["detail"]["code"] == "handoff_code_not_available"
    pay = await mf.submit_payment(client, w, oid)
    await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))
    code = await _code(client, w, oid)
    assert len(code) == 4 and code.isdigit() and await _code(client, w, oid) == code
    for who in ("seller", "admin"):
        assert (await client.get(url, headers=w[who]["headers"])).status_code in (403, 404)
    assert (await client.get(url, headers=c)).status_code == 403  # never the courier
    for step in ("picked-up", "out-for-delivery"):
        await client.post(f"/orders/{oid}/courier/{step}", headers=c)
    done = f"/orders/{oid}/courier/delivered"
    for body in (None, {}, {"code": code, "no_code_reason": "both"}):
        assert (await client.post(done, headers=c, json=body)).json()["detail"]["code"] == "handoff_proof_required", body
    assert (await client.post(done, headers=c, json={"code": _wrong(code)})).json()["detail"]["code"] == "wrong_handoff_code"
    r = await client.post(done, headers=c, json={"code": code})
    assert r.status_code == 200 and r.json()["status"] == "delivered", r.text
    assert r.json()["events"][-1]["note"] == "handoff: code"
    assert (await client.get(url, headers=w["buyer"]["headers"])).status_code == 409


async def test_five_wrong_codes_lock_entry_but_a_reason_still_delivers(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    oid = await _at_the_door(client, w)
    code = await _code(client, w, oid)
    done = f"/orders/{oid}/courier/delivered"
    answers = [(await client.post(done, headers=c, json={"code": _wrong(code)})).status_code for _ in range(5)]
    assert answers == [400] * 5
    r = await client.post(done, headers=c, json={"code": code})
    assert (r.status_code, r.json()["detail"]["code"]) == (429, "handoff_code_locked")
    r = await client.post(done, headers=c, json={"no_code_reason": "buyer sent a friend"})
    assert r.status_code == 200, r.text
    seen = (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()
    assert seen["events"][-1]["note"] == "handoff: no code: buyer sent a friend"


async def test_another_courier_cannot_try_codes(client, totp_clock):
    w = await mf.world(client, totp_clock)
    other = await _other_courier(client, totp_clock, w)
    oid = await _at_the_door(client, w)
    for _ in range(6):
        r = await client.post(f"/orders/{oid}/courier/delivered", headers=other["headers"], json={"code": "0000"})
        assert r.json()["detail"]["code"] == "not_assigned_courier"
    code = await _code(client, w, oid)
    assert (await client.post(f"/orders/{oid}/courier/delivered", headers=w["courier"]["headers"], json={"code": code})).status_code == 200


async def test_a_courier_sees_what_the_job_earns_them(client, totp_clock, settings):
    settings(delivery_commission_percent=10)
    w = await mf.world(client, totp_clock)
    oid, _ = await mf.paid(client, w, fee="60")
    assert (await client.get(f"/orders/{oid}", headers=w["courier"]["headers"])).json()["courier_net"] == "54.00"
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["courier_net"] is None


# ------------------------------------------------------------ earnings
async def test_earnings_are_what_the_ledger_says_net_of_the_platforms_share(client, totp_clock, settings):
    settings(delivery_commission_percent=10)
    w = await mf.world(client, totp_clock)
    c = w["courier"]["headers"]
    empty = (await client.get("/delivery/earnings", headers=c)).json()
    assert (empty["earned"], empty["pending"], empty["held"], empty["paid"], empty["jobs"], empty["payouts"]) == ("0.00", "0.00", "0.00", "0.00", [], [])
    await mf.completed(client, w, fee="600")
    await mf.delivered(client, w, fee="100")
    e = (await client.get("/delivery/earnings", headers=c)).json()
    assert (e["earned"], e["pending"], e["held"], e["paid"]) == ("540.00", "540.00", "90.00", "0.00")
    (job,) = e["jobs"]
    assert (job["fee"], job["platform_cut"], job["net"]) == ("600.00", "60.00", "540.00") and job["order_no"] and job["completed_at"]
    dash = (await client.get("/dashboard/delivery", headers=c)).json()
    assert dash["earned"] == "540.00" and sum(float(x["value"]) for x in dash["earnings_by_week"]) == 540.0

    r = await client.post("/wallet/payout-account", headers=c, json={"method": "bkash", "number": "01712345678", "totp_code": h.next_code(totp_clock, w["courier"]["secret"])})
    assert r.status_code == 200, r.text
    r = await client.post("/admin/payouts", headers=h.ik(w["admin"]["headers"]), json={"payee_id": w["courier"]["id"], "payee_kind": "courier", "amount": "540.00", "trx_id": "PAYOUT0001"})
    assert r.status_code in (200, 201), r.text
    e = (await client.get("/delivery/earnings", headers=c)).json()
    assert (e["earned"], e["pending"], e["paid"]) == ("540.00", "0.00", "540.00")
    assert [(p["amount"], p["trx_id"]) for p in e["payouts"]] == [("540.00", "PAYOUT0001")]

    r = await client.get("/delivery/earnings.csv", headers=c)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv") and r.headers["cache-control"] == "no-store"
    lines = r.text.splitlines()
    assert lines[0] == "type,date,reference,fee,platform_share,amount" and len(lines) == 3
    assert lines[1].startswith("delivery,") and lines[1].endswith(",600.00,60.00,540.00")
    assert lines[2].startswith("payout,") and lines[2].endswith("bKash PAYOUT0001,,,540.00")
    assert "01712345678" not in r.text


async def test_nobody_reads_another_couriers_earnings(client, totp_clock):
    w = await mf.world(client, totp_clock)
    other = await _other_courier(client, totp_clock, w)
    await mf.completed(client, w)
    assert (await client.get("/delivery/earnings", headers=other["headers"])).json()["jobs"] == []
    assert len((await client.get("/delivery/earnings.csv", headers=other["headers"])).text.splitlines()) == 1
    for url in ("/delivery/earnings", "/delivery/earnings.csv"):
        assert (await client.get(url, headers=w["buyer"]["headers"])).status_code == 403


# ------------------------------------------------------------ notifications
async def _notes(client, u) -> list[dict]:
    return (await client.get("/notifications", headers=u["headers"])).json()


def _routes(notes: list[dict]) -> dict[str, str]:
    return {n["type"]: n["target"]["route"] for n in notes}


async def test_a_new_request_reaches_on_duty_couriers_of_that_area_only(client, totp_clock):
    w = await mf.world(client, totp_clock)
    far = await _other_courier(client, totp_clock, w, ("Sylhet",))
    off = await h.make_courier(client, totp_clock, w["admin"], 3, ["Dhaka"])
    await _off(client, off)
    await mf.open_for_offers(client, w)
    mine = [n for n in await _notes(client, w["courier"]) if n["type"] == "courier_request"]
    assert len(mine) == 1 and mine[0]["target"]["route"] == "/delivery/requests"
    assert set(mine[0]["payload"]) == {"order_no"}  # no order id, no people, no areas
    for other in (far, off):
        assert "courier_request" not in _routes(await _notes(client, other))


async def test_every_courier_notice_opens_a_delivery_page(client, totp_clock):
    w = await mf.world(client, totp_clock)
    c = w["courier"]
    rules = {"title_en": "Rules", "title_bn": "নিয়ম", "body_en": "Be on time.", "body_bn": "সময়মতো পৌঁছান।"}
    await client.post("/admin/delivery-rules", headers=w["admin"]["headers"], json=rules)
    await client.post("/delivery/rules/ack", headers=c["headers"])
    oid, _ = await mf.delivered(client, w, fee="200")
    await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "not as ordered"})
    routes = _routes(await _notes(client, c))
    assert routes["rules_updated"] == "/delivery/rules"
    assert routes["offer_selected"] == routes["pickup_ready"] == routes["order_disputed"] == f"/delivery/jobs/{oid}"
    assert "fee_verified" not in routes
    assert routes["role_approved"] == "/delivery"
    await client.post(f"/admin/orders/{oid}/resolve-dispute", headers=h.ik(w["admin"]["headers"]), json={"reason": "no fault found"})
    assert _routes(await _notes(client, c))["earning_released"] == "/delivery/earnings"
    opened = (await _notes(client, c))[0]
    r = await client.post(f"/notifications/{opened['id']}/open", headers=c["headers"])
    assert r.json()["route"].startswith("/delivery")


async def test_push_and_email_links_for_a_courier_stay_in_the_delivery_console(client, totp_clock):
    from app.models.enums import AccountType
    from app.services.notifications import link_for

    o = {"order_id": "11111111-1111-1111-1111-111111111111"}
    assert link_for("pickup_ready", o, AccountType.DELIVERY) == f"/delivery/jobs/{o['order_id']}"
    assert link_for("order_delivered", o, AccountType.DELIVERY) == f"/delivery/jobs/{o['order_id']}"
    assert link_for("courier_request", {}, AccountType.DELIVERY) == "/delivery/requests"
    assert link_for("order_delivered", o, AccountType.USER) == f"/app/orders/{o['order_id']}"
