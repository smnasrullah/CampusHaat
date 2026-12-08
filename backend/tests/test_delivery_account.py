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
        await client.post(f"/orders/{oid}/courier/{step}", headers=c)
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
        r = await client.post(f"/orders/{oid}/courier/{step}", headers=c)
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
