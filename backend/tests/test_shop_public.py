"""The shop's page that anyone can open: what it sells and how it is rated, nothing about who or where exactly."""
import pytest

from tests import helpers as h
from tests.test_my_listings import buy
from tests.test_shop_console import step, suspend


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop, buyer = await h.make_shop(client, totp_clock, admin), await h.register(client, totp_clock)
    listing = await h.make_listing(client, shop, await h.first_institution_id())
    profile = (await client.get("/shop/profile", headers=shop["headers"])).json()
    return {"admin": admin, "shop": shop, "buyer": buyer, "id": listing["id"], "slug": profile["slug"], "profile": profile}


async def test_a_guest_sees_the_shop_and_what_it_sells(client, world):
    await client.patch("/shop/profile", headers=world["shop"]["headers"], json={
        "description": "Call 01712 345678 or write to owner@example.com", "opening_hours": {"days": [5, 6], "open": "10:00", "close": "20:00"}})
    r = await client.get(f"/public/shops/{world['slug']}")
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"slug", "name", "district", "description", "opening_hours", "rating", "rating_count", "items", "total", "page", "page_size"}
    assert body["name"] == world["profile"]["name"] and body["district"]["name_en"] == "Dhaka"
    assert body["description"] == "Call […] or write to […]"
    assert body["opening_hours"] == {"days": [5, 6], "open": "10:00", "close": "20:00"}
    assert [i["id"] for i in body["items"]] == [world["id"]] and body["total"] == 1
    assert world["profile"]["address"] not in r.text and world["shop"]["id"] not in r.text


async def test_a_listing_points_to_its_shop_without_an_internal_id(client, world):
    guest = (await client.get(f"/listings/{world['id']}")).json()
    assert guest["shop_slug"] == world["slug"] and "shop_id" not in guest
    # a signed-in page knows the shop's id from the listing; the same page answers to it
    member = (await client.get(f"/listings/{world['id']}", headers=world["buyer"]["headers"])).json()
    assert (await client.get(f"/public/shops/{member['shop_id']}")).json()["slug"] == world["slug"]


async def test_paused_items_are_not_shown(client, world):
    await client.post(f"/listings/{world['id']}/pause", headers=world["shop"]["headers"])
    assert (await client.get(f"/public/shops/{world['slug']}")).json()["items"] == []


async def test_no_page_without_the_admins_approval(client, world, totp_clock):
    assert (await client.get("/public/shops/no-such-shop")).status_code == 404
    waiting = await h.register(client, totp_clock, account_type="shop", districts=("Dhaka",))
    await h.verify_user(client, totp_clock, world["admin"], waiting)  # NID approved, application not yet
    r = await client.get("/shop/profile", headers=waiting["headers"])
    assert r.status_code == 200, r.text
    slug = r.json()["slug"]
    assert (await client.get(f"/public/shops/{slug}")).status_code == 404
    await suspend(client, world)
    r = await client.get(f"/public/shops/{world['slug']}")
    assert r.status_code == 404 and r.json()["detail"]["code"] == "shop_not_found", r.text


async def test_a_review_of_the_shop_shows_on_both_its_pages(client, world):
    oid = (await buy(client, world["buyer"], world["id"]))["id"]
    for action, body in (("accept", None), ("ready", None), ("handover", {"no_code_reason": "known"})):
        assert (await step(client, world["shop"], oid, action, body)).status_code == 200
    r = await client.post("/reviews", headers=world["buyer"]["headers"], json={"context": "order", "context_id": oid, "rating": 5})
    assert r.status_code == 201, r.text
    public = (await client.get(f"/public/shops/{world['slug']}")).json()
    assert (public["rating"], public["rating_count"]) == (5.0, 1)
    mine = (await client.get("/shop/profile", headers=world["shop"]["headers"])).json()
    assert (mine["rating"], mine["rating_count"]) == (5.0, 1)
