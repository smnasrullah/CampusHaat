"""The shop's inventory pages: stock levels, low items, one item's history, categories (Phase 23-3)."""
import pytest

from tests import helpers as h
from tests.test_my_listings import buy


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop, buyer = await h.make_shop(client, totp_clock, admin), await h.register(client, totp_clock)
    listing = await h.make_listing(client, shop, await h.first_institution_id())  # stock 2
    return {"admin": admin, "shop": shop, "buyer": buyer, "id": listing["id"]}


async def get(client, u, path: str, **params):
    return await client.get(path, headers=u["headers"], params=params)


async def test_stock_levels_say_which_items_are_low(client, world):
    shop = world["shop"]
    plenty = await h.make_listing(client, shop, await h.first_institution_id())
    await client.patch(f"/listings/{plenty['id']}", headers=shop["headers"], json={"quantity": 40, "low_stock_at": 10})
    rows = (await get(client, shop, "/shop/stock")).json()
    assert rows["total"] == 2
    assert {r["id"]: (r["quantity"], r["level"], r["low"]) for r in rows["items"]} == {world["id"]: (2, 3, True), plenty["id"]: (40, 10, False)}
    low = (await get(client, shop, "/shop/stock", low=True)).json()
    assert [r["id"] for r in low["items"]] == [world["id"]]


async def test_an_items_history_says_who_and_why(client, world):
    shop, lid = world["shop"], world["id"]
    order = await buy(client, world["buyer"], lid)
    await client.patch(f"/listings/{lid}", headers=shop["headers"], json={"quantity": 9})
    body = (await get(client, shop, f"/shop/stock/{lid}/history")).json()
    assert body["title"] == "Engineering Mathematics Vol 1" and body["quantity"] == 9
    assert [(m["change"], m["quantity_after"], m["reason"], m["by"], m["order_no"]) for m in body["items"]] == [
        (8, 9, "edit", "you", None), (-1, 1, "order", "buyer", order["order_no"]), (2, 2, "created", "you", None),
    ]


async def test_another_shops_history_does_not_exist(client, world, totp_clock):
    other = await h.make_shop(client, totp_clock, world["admin"])
    r = await get(client, other, f"/shop/stock/{world['id']}/history")
    assert r.status_code == 404 and r.json()["detail"]["code"] == "listing_not_found"
    assert (await get(client, other, "/shop/stock")).json()["total"] == 0
    for u in (world["buyer"],):
        assert (await get(client, u, f"/shop/stock/{world['id']}/history")).status_code == 403
        assert (await get(client, u, "/shop/stock")).status_code == 403
        assert (await get(client, u, "/shop/categories")).status_code == 403


async def test_categories_count_my_items(client, world):
    shop = world["shop"]
    category = (await client.get("/categories")).json()[-1]
    await client.patch(f"/listings/{world['id']}", headers=shop["headers"], json={"category_id": category["id"]})
    await h.make_listing(client, shop, await h.first_institution_id())
    rows = (await get(client, shop, "/shop/categories")).json()
    assert [(r["category_id"], r["total"], r["on_sale"]) for r in rows] == [(category["id"], 1, 1), (None, 1, 1)]
    assert (await get(client, shop, "/listings/mine", category_id=category["id"])).json()["total"] == 1


async def test_the_dashboard_counts_every_low_item_though_it_names_only_a_few(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop = await h.make_shop(client, totp_clock, admin)
    uni = await h.first_institution_id()
    for _ in range(10):  # each starts with stock 2, below the level of 3
        await h.make_listing(client, shop, uni)
    d = (await client.get("/dashboard/shop", headers=shop["headers"])).json()
    assert (len(d["low_stock"]), d["low_stock_count"]) == (8, 10)
