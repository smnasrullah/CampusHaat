"""Stock: every change is written down, a stale edit never overwrites a sale, and running low is said once (Phase 23-3)."""
import uuid

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Notification, StockMovement
from app.services import listings
from tests import helpers as h
from tests.test_my_listings import act, buy, cancel


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop, buyer = await h.make_shop(client, totp_clock, admin), await h.register(client, totp_clock)
    uni = await h.first_institution_id()
    listing = await h.make_listing(client, shop, uni)  # price 450, stock 2
    return {"admin": admin, "shop": shop, "buyer": buyer, "id": listing["id"], "uni": uni}


async def movements(lid: str) -> list[tuple[int, int, str]]:
    async with SessionLocal() as db:
        rows = (await db.execute(select(StockMovement).where(StockMovement.listing_id == uuid.UUID(lid)).order_by(StockMovement.id))).scalars()
        return [(m.change, m.quantity_after, m.reason) for m in rows]


async def patch(client, u, lid: str, **body):
    return await client.patch(f"/listings/{lid}", headers=u["headers"], json=body)


async def low_notices(user_id: str) -> int:
    async with SessionLocal() as db:
        stmt = select(Notification).where(Notification.user_id == uuid.UUID(user_id), Notification.type == "low_stock")
        return len((await db.execute(stmt)).scalars().all())


async def test_every_stock_change_is_written_down(client, world):
    shop, buyer, lid = world["shop"], world["buyer"], world["id"]
    order = await buy(client, buyer, lid, 2)
    await cancel(client, buyer, order["id"])
    assert (await patch(client, shop, lid, quantity=10)).status_code == 200
    assert (await patch(client, shop, lid, title="Engineering Mathematics Vol 2")).status_code == 200  # no stock change
    assert (await act(client, shop, lid, "mark-sold")).status_code == 200
    assert await movements(lid) == [(2, 2, "created"), (-2, 0, "order"), (2, 2, "restock"), (8, 10, "edit"), (-10, 0, "sold")]


async def test_a_copy_starts_its_own_history(client, world):
    copy = (await act(client, world["shop"], world["id"], "duplicate")).json()
    assert await movements(copy["id"]) == [(2, 2, "created")]


async def test_a_stale_stock_edit_does_not_bring_sold_units_back(client, world):
    shop, buyer, lid = world["shop"], world["buyer"], world["id"]
    await buy(client, buyer, lid, 1)  # the shop's screen still says 2
    r = await patch(client, shop, lid, quantity=5, expected_quantity=2)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "stock_changed", r.text
    r = await patch(client, shop, lid, quantity=4, expected_quantity=1)
    assert r.status_code == 200 and r.json()["quantity"] == 4, r.text


async def test_a_refused_stale_edit_changes_nothing_else_either(client, world):
    shop, buyer, lid = world["shop"], world["buyer"], world["id"]
    await buy(client, buyer, lid, 1)
    assert (await patch(client, shop, lid, price="1.00", quantity=5, expected_quantity=2)).status_code == 409
    assert (await client.get(f"/listings/{lid}", headers=shop["headers"])).json()["price"] == "450.00"


async def test_bulk_takes_its_row_locks_in_id_order(client, world, monkeypatch):
    """Orders lock listings in id order; any other order here can deadlock with them."""
    shop = world["shop"]
    ids = [world["id"]] + [(await h.make_listing(client, shop, world["uni"]))["id"] for _ in range(3)]
    seen: list[uuid.UUID] = []
    real = listings.BULK["pause"]

    async def spy(db, listing_id, user):
        seen.append(listing_id)
        return await real(db, listing_id, user)

    monkeypatch.setitem(listings.BULK, "pause", spy)
    asked = sorted(ids, reverse=True)
    r = await client.post("/listings/bulk", headers=shop["headers"], json={"ids": asked, "action": "pause"})
    assert r.status_code == 200, r.text
    assert seen == sorted(seen)
    assert [x["id"] for x in r.json()["results"]] == asked  # answered in the order asked


async def test_running_low_is_said_once_per_crossing(client, world):
    shop, buyer, lid = world["shop"], world["buyer"], world["id"]
    assert (await patch(client, shop, lid, quantity=6, low_stock_at=4)).status_code == 200
    await buy(client, buyer, lid, 1)  # 5: above
    assert await low_notices(shop["id"]) == 0
    await buy(client, buyer, lid, 1)  # 4: crossed
    await buy(client, buyer, lid, 1)  # 3: already low
    assert await low_notices(shop["id"]) == 1


async def test_low_stock_uses_three_unless_the_shop_says_otherwise(client, world):
    shop, buyer, lid = world["shop"], world["buyer"], world["id"]
    await patch(client, shop, lid, quantity=5)
    await buy(client, buyer, lid, 2)  # 3
    assert await low_notices(shop["id"]) == 1
    dash = (await client.get("/dashboard/shop", headers=shop["headers"])).json()
    assert [x["id"] for x in dash["low_stock"]] == [lid]
    await patch(client, shop, lid, low_stock_at=1)
    assert (await client.get("/dashboard/shop", headers=shop["headers"])).json()["low_stock"] == []


async def test_a_student_seller_is_not_sent_low_stock_notices(client, totp_clock):
    seller, buyer = await h.register(client, totp_clock), await h.register(client, totp_clock)
    listing = await h.make_listing(client, seller, await h.first_institution_id())
    await patch(client, seller, listing["id"], quantity=4)
    await buy(client, buyer, listing["id"], 1)
    assert await low_notices(seller["id"]) == 0
