"""The shop security pass (docs/SECURITY-AUDIT-SHOP.md): who may call what, one shop against another, and what a
request may not set."""
import uuid

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.main import app
from app.models import Listing, Order
from tests import helpers as h
from tests.test_my_listings import buy

NOBODY = str(uuid.uuid4())
SHOP_ROUTES = sorted(
    (method.upper(), path.removeprefix("/api/v1").replace("{listing_id}", NOBODY))
    for path, ops in app.openapi()["paths"].items() if path.startswith("/api/v1/shop/") for method in ops
)


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    mine, theirs = await h.make_shop(client, totp_clock, admin), await h.make_shop(client, totp_clock, admin)
    buyer = await h.register(client, totp_clock)
    uni = await h.first_institution_id()
    listing = await h.make_listing(client, mine, uni)  # price 450, stock 2
    return {"admin": admin, "mine": mine, "theirs": theirs, "buyer": buyer, "id": listing["id"], "uni": uni}


async def row(lid: str) -> Listing:
    async with SessionLocal() as db:
        return (await db.execute(select(Listing).where(Listing.id == uuid.UUID(lid)))).scalar_one()


async def test_every_shop_route_is_for_a_shop_account_only(client, world, totp_clock):
    assert len(SHOP_ROUTES) >= 12  # the list is read from the app: a new route is covered without editing this file
    courier = await h.make_courier(client, totp_clock, world["admin"], 7, ["Dhaka"])
    for method, path in SHOP_ROUTES:
        assert (await client.request(method, path)).status_code == 401, (method, path)
        for who in (world["buyer"], courier, world["admin"]):
            r = await client.request(method, path, headers=who["headers"], params={"report": "sales"}, files={"file": ("a.csv", b"id\n", "text/csv")} if "import" in path else None,
                                     json={} if method == "PATCH" else None)
            assert r.status_code == 403, (method, path, r.status_code, r.text)


async def test_another_shop_cannot_touch_my_items(client, world):
    lid, other = world["id"], world["theirs"]["headers"]
    for method, path, body in (
        ("PATCH", f"/listings/{lid}", {"price": "1"}), ("DELETE", f"/listings/{lid}", None), ("POST", f"/listings/{lid}/pause", None),
        ("POST", f"/listings/{lid}/resume", None), ("POST", f"/listings/{lid}/mark-sold", None), ("POST", f"/listings/{lid}/restore", None),
        ("POST", f"/listings/{lid}/duplicate", None), ("PATCH", f"/listings/{lid}/images/order", {"image_ids": [NOBODY]}),
        ("DELETE", f"/listings/{lid}/images/{NOBODY}", None),
    ):
        r = await client.request(method, path, headers=other, json=body)
        assert r.status_code in (403, 404), (method, path, r.status_code, r.text)
    r = await client.post("/listings/bulk", headers=other, json={"ids": [lid], "action": "delete"})
    assert r.status_code == 200 and r.json()["results"][0]["ok"] is False
    r = await client.post(f"/listings/{lid}/images", headers=other, files={"file": ("a.png", b"\x89PNG\r\n\x1a\n", "image/png")})
    assert r.status_code in (403, 404), r.text
    assert (await client.get(f"/shop/stock/{lid}/history", headers=other)).status_code == 404
    item = await row(lid)
    assert (str(item.price), item.quantity, item.status.value) == ("450.00", 2, "active")


async def test_another_shop_cannot_see_or_move_my_orders(client, world):
    oid = (await buy(client, world["buyer"], world["id"]))["id"]
    other = world["theirs"]["headers"]
    for method, path, body in (
        ("GET", f"/orders/{oid}", None), ("GET", f"/orders/{oid}/handoff-code", None), ("POST", f"/orders/{oid}/accept", None),
        ("POST", f"/orders/{oid}/reject", {"reason": "not mine"}), ("POST", f"/orders/{oid}/ready", None),
        ("POST", f"/orders/{oid}/handover", {"no_code_reason": "not mine"}), ("POST", f"/orders/{oid}/cancel", {"reason": "not mine"}),
    ):
        r = await client.request(method, path, headers=other, json=body)
        assert r.status_code in (403, 404), (method, path, r.status_code, r.text)
    assert (await client.get("/shop/queue", headers=other)).json()["orders"] == []
    assert (await client.get("/shop/history", headers=other)).json()["total"] == 0
    async with SessionLocal() as db:
        assert (await db.execute(select(Order.status).where(Order.id == uuid.UUID(oid)))).scalar_one().value == "placed"


async def test_an_update_cannot_set_what_is_not_the_sellers_to_set(client, world):
    mine = world["mine"]["headers"]
    before = await row(world["id"])
    r = await client.patch(f"/listings/{world['id']}", headers=mine, json={
        "title": "Still my atlas", "seller_id": world["theirs"]["id"], "shop_id": None, "id": NOBODY, "kind": "accessory", "rating": 5, "rating_count": 99,
        "view_count": 1000, "removed_reason": None, "created_at": "2000-01-01T00:00:00Z", "images": [],
    })
    assert r.status_code == 200, r.text
    after = await row(world["id"])
    assert after.title == "Still my atlas"
    for field in ("seller_id", "shop_id", "kind", "rating", "rating_count", "view_count", "created_at"):
        assert getattr(after, field) == getattr(before, field), field
    for body in ({"status": "removed"}, {"status": "archived"}, {"price": "0"}, {"price": "-5"}, {"price": "1.234"}, {"quantity": -1}, {"quantity": 1001}, {"low_stock_at": -1}):
        assert (await client.patch(f"/listings/{world['id']}", headers=mine, json=body)).status_code == 422, body


async def test_a_new_listing_belongs_to_the_caller_whatever_it_says(client, world):
    r = await client.post("/listings", headers=world["mine"]["headers"], json={
        "kind": "book", "title": "Physiology", "condition": "new", "price": "300", "quantity": 1, "seller_id": world["theirs"]["id"], "shop_id": NOBODY, "status": "removed", "rating": 5,
    })
    assert r.status_code == 201, r.text
    assert (r.json()["seller_id"], r.json()["status"], r.json()["rating"]) == (world["mine"]["id"], "active", 0)


async def test_the_buyer_cannot_name_the_price_or_take_what_is_not_there(client, world):
    def order(items: list[dict], **extra):
        return client.post("/orders", headers=h.ik(world["buyer"]["headers"]), json={"items": items, "fulfillment": "pickup", "item_payment_method": "cash_at_pickup", **extra})

    for quantity in (0, -1, 3):
        r = await order([{"listing_id": world["id"], "quantity": quantity}])
        assert r.status_code in (400, 422), (quantity, r.text)
    r = await order([{"listing_id": world["id"], "quantity": 1, "unit_price": "1"}], items_total="1", seller_id=world["theirs"]["id"])
    assert r.status_code == 201, r.text
    assert (r.json()["items_total"], r.json()["seller_id"]) == ("450.00", world["mine"]["id"])
