"""The shop's counter (Phase 23-3): the queue, pickup with the buyer's code, and what a suspended shop may still do."""
import uuid

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Notification, Order
from app.models.base import utcnow
from tests import helpers as h
from tests.test_my_listings import buy


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop, buyer = await h.make_shop(client, totp_clock, admin), await h.register(client, totp_clock)
    uni = await h.first_institution_id()
    listing = await h.make_listing(client, shop, uni)  # price 450, stock 2
    return {"admin": admin, "shop": shop, "buyer": buyer, "id": listing["id"], "uni": uni}


def code_of(r) -> str:
    return r.json()["detail"]["code"]


async def step(client, u, oid: str, action: str, body: dict | None = None):
    return await client.post(f"/orders/{oid}/{action}", headers=u["headers"], json=body)


async def ready(client, w) -> str:
    oid = (await buy(client, w["buyer"], w["id"]))["id"]
    for action in ("accept", "ready"):
        assert (await step(client, w["shop"], oid, action)).status_code == 200
    return oid


async def buyers_code(client, w, oid: str) -> str:
    r = await client.get(f"/orders/{oid}/handoff-code", headers=w["buyer"]["headers"])
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store", r.text
    return r.json()["code"]


async def suspend(client, w, how: str = "suspend") -> None:
    r = await client.post(f"/admin/applications/{w['shop']['id']}/{how}", headers=w["admin"]["headers"], json={"reason": "Selling scanned textbooks"})
    assert r.status_code == 200, r.text


# ------------------------------------------------------------ pickup code
async def test_the_shop_hands_over_with_the_buyers_code(client, world):
    oid = await ready(client, world)
    code = await buyers_code(client, world, oid)
    r = await step(client, world["shop"], oid, "handover")
    assert r.status_code == 400 and code_of(r) == "handoff_proof_required", r.text
    wrong = f"{(int(code) + 1) % 10000:04d}"
    r = await step(client, world["shop"], oid, "handover", {"code": wrong})
    assert r.status_code == 400 and code_of(r) == "wrong_handoff_code"
    r = await step(client, world["shop"], oid, "handover", {"code": code})
    assert r.status_code == 200 and r.json()["status"] == "completed", r.text
    assert r.json()["events"][-1]["note"] == "handoff: code"


async def test_without_the_code_the_shop_says_why_on_the_timeline(client, world):
    oid = await ready(client, world)
    r = await step(client, world["shop"], oid, "handover", {"no_code_reason": "buyer's phone was dead"})
    assert r.status_code == 200 and r.json()["events"][-1]["note"] == "handoff: no code: buyer's phone was dead", r.text


async def test_five_wrong_codes_lock_code_entry(client, world):
    oid = await ready(client, world)
    code = await buyers_code(client, world, oid)
    wrong = f"{(int(code) + 1) % 10000:04d}"
    for _ in range(5):
        assert (await step(client, world["shop"], oid, "handover", {"code": wrong})).status_code == 400
    r = await step(client, world["shop"], oid, "handover", {"code": code})
    assert r.status_code == 429 and code_of(r) == "handoff_code_locked"


async def test_the_buyer_confirms_without_a_code(client, world):
    oid = await ready(client, world)
    assert (await step(client, world["buyer"], oid, "confirm-received")).json()["status"] == "completed"


async def test_the_code_is_the_buyers_only_and_only_when_ready(client, world, totp_clock):
    oid = (await buy(client, world["buyer"], world["id"]))["id"]
    r = await client.get(f"/orders/{oid}/handoff-code", headers=world["buyer"]["headers"])
    assert r.status_code == 409 and code_of(r) == "handoff_code_not_available"
    await step(client, world["shop"], oid, "accept")
    await step(client, world["shop"], oid, "ready")
    stranger = await h.register(client, totp_clock)
    for u in (world["shop"], stranger):
        r = await client.get(f"/orders/{oid}/handoff-code", headers=u["headers"])
        assert r.status_code in (403, 404), r.text


# ------------------------------------------------------------ rejected / suspended shop (S1)
async def on_sale(client, w, who: dict | None = None) -> bool:
    headers = who["headers"] if who else {}
    found = (await client.get("/listings", headers=headers, params={"seller_id": w["shop"]["id"]})).json()["total"]
    one = (await client.get(f"/listings/{w['id']}", headers=headers)).status_code
    assert (found == 1) == (one == 200), (found, one)
    return found == 1


@pytest.mark.parametrize("how", ["suspend", "reject"])
async def test_items_of_a_stopped_shop_are_not_shown_or_ordered(client, world, how):
    buyer = world["buyer"]
    assert (await client.put(f"/wishlist/{world['id']}", headers=buyer["headers"])).status_code < 300
    assert await on_sale(client, world) and await on_sale(client, world, buyer)
    await suspend(client, world, how)
    assert not await on_sale(client, world) and not await on_sale(client, world, buyer)
    assert world["id"] not in (await client.get("/public/sitemap.xml")).text
    assert (await client.get("/wishlist", headers=buyer["headers"])).json() == []
    r = await client.post(
        "/orders", headers=h.ik(buyer["headers"]),
        json={"items": [{"listing_id": world["id"], "quantity": 1}], "fulfillment": "pickup", "item_payment_method": "cash_at_pickup"},
    )
    assert r.status_code == 400 and code_of(r) == "listing_unavailable", r.text


async def test_a_suspended_shop_accepts_nothing_new_but_finishes_what_it_accepted(client, world):
    accepted = (await buy(client, world["buyer"], world["id"]))["id"]
    waiting = (await buy(client, world["buyer"], world["id"]))["id"]
    assert (await step(client, world["shop"], accepted, "accept")).status_code == 200
    await suspend(client, world)
    r = await step(client, world["shop"], waiting, "accept")
    assert r.status_code == 403 and code_of(r) == "application_suspended", r.text
    assert (await step(client, world["shop"], accepted, "ready")).status_code == 200
    r = await step(client, world["shop"], accepted, "handover", {"code": await buyers_code(client, world, accepted)})
    assert r.status_code == 200, r.text
    assert (await step(client, world["shop"], waiting, "reject", {"reason": "shop is closed"})).status_code == 200
    assert (await client.get("/shop/queue", headers=world["shop"]["headers"])).status_code == 200


# ------------------------------------------------------------ queue (S4)
async def test_the_queue_has_every_open_order_oldest_first_with_a_first_name(client, world):
    shop, buyer = world["shop"], world["buyer"]
    await client.patch(f"/listings/{world['id']}", headers=shop["headers"], json={"quantity": 10})
    first, second = [(await buy(client, buyer, world["id"]))["id"] for _ in range(2)]
    done = await ready(client, world)
    await step(client, buyer, done, "confirm-received")
    body = (await client.get("/shop/queue", headers=shop["headers"])).json()
    assert [o["id"] for o in body["orders"]] == [first, second] and body["accept_within_minutes"] == 60
    name = body["orders"][0]["buyer_first_name"]
    assert name and " " not in name
    history = (await client.get("/shop/history", headers=shop["headers"])).json()
    assert [o["id"] for o in history["items"]] == [done] and history["total"] == 1


async def test_an_old_open_order_stays_on_the_board_after_a_hundred_newer_ones(client, world):
    shop = world["shop"]
    old = (await buy(client, world["buyer"], world["id"]))["id"]
    async with SessionLocal() as db:
        row = (await db.execute(select(Order).where(Order.id == uuid.UUID(old)))).scalar_one()
        for n in range(100):
            db.add(Order(order_no=f"CH-OLD{n:05d}", buyer_id=row.buyer_id, seller_id=row.seller_id, shop_id=row.shop_id, fulfillment=row.fulfillment,
                         item_payment_method=row.item_payment_method, items_total=row.items_total, status="completed", completed_at=utcnow()))
        await db.commit()
    assert [o["id"] for o in (await client.get("/shop/queue", headers=shop["headers"])).json()["orders"]] == [old]


async def test_another_shops_queue_is_empty_and_students_are_refused(client, world, totp_clock):
    await buy(client, world["buyer"], world["id"])
    other = await h.make_shop(client, totp_clock, world["admin"])
    assert (await client.get("/shop/queue", headers=other["headers"])).json()["orders"] == []
    for path in ("/shop/queue", "/shop/history", "/shop/profile"):
        r = await client.get(path, headers=world["buyer"]["headers"])
        assert r.status_code == 403 and code_of(r) == "account_type_forbidden", path
        assert (await client.get(path)).status_code == 401, path


# ------------------------------------------------------------ profile
async def test_the_shop_sets_hours_description_and_accept_time(client, world):
    shop = world["shop"]
    body = {"description": "Medical books", "opening_hours": {"days": [6, 0, 1], "open": "09:00", "close": "20:00"}, "accept_within_minutes": 30}
    r = await client.patch("/shop/profile", headers=shop["headers"], json=body)
    assert r.status_code == 200, r.text
    got = (await client.get("/shop/profile", headers=shop["headers"])).json()
    assert got["opening_hours"] == {"days": [0, 1, 6], "open": "09:00", "close": "20:00"}
    assert got["accept_within_minutes"] == 30 and got["description"] == "Medical books" and got["approval_status"] == "approved"
    assert (await client.get("/shop/queue", headers=shop["headers"])).json()["accept_within_minutes"] == 30


@pytest.mark.parametrize("body", [
    {"name": "Another name"}, {"approval_status": "approved"}, {"address": "Somewhere else 12"}, {"rating": 5},
    {"accept_within_minutes": 4}, {"accept_within_minutes": 1441}, {"opening_hours": {"days": [7], "open": "09:00", "close": "20:00"}},
])
async def test_the_profile_refuses_what_the_shop_may_not_set(client, world, body):
    assert (await client.patch("/shop/profile", headers=world["shop"]["headers"], json=body)).status_code == 422


# ------------------------------------------------------------ notifications (S6)
async def routes(client, u) -> dict[str, str]:
    rows = (await client.get("/notifications", headers=u["headers"])).json()
    return {n["type"]: n["target"]["route"] for n in rows}


async def test_shop_notifications_open_the_shop_console(client, world):
    shop, buyer = world["shop"], world["buyer"]
    await client.patch(f"/listings/{world['id']}", headers=shop["headers"], json={"quantity": 4})  # one sale makes it low
    oid = await ready(client, world)
    await step(client, buyer, oid, "confirm-received")
    r = await client.post("/reviews", headers=buyer["headers"], json={"context": "order", "context_id": oid, "rating": 5})
    assert r.status_code == 201, r.text
    got = await routes(client, shop)
    for kind in ("order_new", "order_status", "review_new"):
        assert got[kind] == f"/shop/orders/{oid}", (kind, got)
    assert got["low_stock"] == f"/shop/listings?item={world['id']}" and got["role_approved"] == "/shop"
    async with SessionLocal() as db:
        note = (await db.execute(select(Notification).where(Notification.type == "order_new"))).scalar_one()
    assert (await client.post(f"/notifications/{note.id}/open", headers=shop["headers"])).json() == {"route": f"/shop/orders/{oid}"}
