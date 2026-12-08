"""Drive orders to money states through the real API (shared by the money and concurrency tests)."""
import itertools

from tests import helpers as h

_trx = itertools.count(1)


def trx(prefix: str = "BK") -> str:
    return f"{prefix}{next(_trx):08d}"


async def world(client, clock):
    admin = await h.make_admin(client, clock)
    inst = await h.first_institution_id()
    dhaka = await h.district_id(client, "Dhaka")
    seller, buyer = await h.register(client, clock), await h.register(client, clock)
    await h.verify_user(client, clock, admin, seller)
    await h.verify_user(client, clock, admin, buyer)
    courier = await h.make_courier(client, clock, admin, 1, ["Dhaka"])
    listing = await h.make_listing(client, seller, inst, area_id=dhaka)
    return {"admin": admin, "seller": seller, "buyer": buyer, "courier": courier, "listing": listing, "dhaka": dhaka}


async def open_for_offers(client, w, method: str = "cod") -> str:
    body = {"items": [{"listing_id": w["listing"]["id"], "quantity": 1}], "fulfillment": "delivery", "item_payment_method": method,
            "drop_area_id": w["dhaka"], "drop_address": "Flat 4B, Road 7, Dhanmondi"}
    r = await client.post("/orders", headers=w["buyer"]["headers"], json=body)
    assert r.status_code == 201, r.text
    oid = r.json()["id"]
    assert (await client.post(f"/orders/{oid}/accept", headers=w["seller"]["headers"])).status_code == 200
    return oid


async def offer(client, w, oid: str, fee: str, courier=None) -> str:
    r = await client.post(f"/delivery/requests/{oid}/offer", headers=(courier or w["courier"])["headers"], json={"fee": fee, "eta_minutes": 60})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def awaiting_payment(client, w, method: str = "cod", fee: str = "60") -> str:
    oid = await open_for_offers(client, w, method)
    off = await offer(client, w, oid, fee)
    r = await client.post(f"/orders/{oid}/offers/{off}/select", headers=w["buyer"]["headers"])
    assert r.status_code == 200, r.text
    return oid


async def submit_payment(client, w, oid: str, trx_id: str | None = None, method: str = "bkash") -> dict:
    r = await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(w["buyer"]["headers"]),
                          json={"method": method, "sender_number": "01712345678", "trx_id": trx_id or trx()})
    assert r.status_code == 201, r.text
    return r.json()


async def paid(client, w, method: str = "cod", fee: str = "60") -> tuple[str, dict]:
    """Order at COURIER_ASSIGNED with a verified payment."""
    oid = await awaiting_payment(client, w, method, fee)
    pay = await submit_payment(client, w, oid)
    r = await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))
    assert r.status_code == 200, r.text
    return oid, pay


async def delivered(client, w, method: str = "cod", fee: str = "60") -> tuple[str, dict]:
    oid, pay = await paid(client, w, method, fee)
    for step in ("picked-up", "out-for-delivery", "delivered"):
        r = await client.post(f"/orders/{oid}/courier/{step}", headers=w["courier"]["headers"], json=h.proof(step))
        assert r.status_code == 200, r.text
    return oid, pay


async def completed(client, w, method: str = "cod", fee: str = "60") -> str:
    oid, _ = await delivered(client, w, method, fee)
    r = await client.post(f"/orders/{oid}/confirm-received", headers=w["buyer"]["headers"])
    assert r.status_code == 200 and r.json()["status"] == "completed", r.text
    return oid


async def wallet(client, u) -> dict:
    return (await client.get("/wallet", headers=u["headers"])).json()


async def recon(client, w) -> dict:
    r = await client.get("/admin/reconciliation", headers=w["admin"]["headers"])
    assert r.status_code == 200, r.text
    return r.json()


async def set_wallet(client, clock, u, method: str = "bkash", number: str = "01911223344"):
    r = await client.post("/wallet/payout-account", headers=u["headers"],
                          json={"method": method, "number": number, "totp_code": h.next_code(clock, u["secret"])})
    assert r.status_code == 200, r.text
    return r.json()
