"""Wishlist and cart: own entries only, idempotent writes, stock and ownership rules."""
import uuid

from tests import helpers as h


async def _world(client, clock):
    admin = await h.make_admin(client, clock)
    inst = await h.first_institution_id()
    seller, buyer, other = [await h.register(client, clock) for _ in range(3)]
    for u in (seller, buyer, other):
        await h.verify_user(client, clock, admin, u)
    return seller, buyer, other, await h.make_listing(client, seller, inst)


async def test_wishlist_is_private_and_idempotent(client, totp_clock):
    _, buyer, other, listing = await _world(client, totp_clock)
    url = f"/wishlist/{listing['id']}"
    for _ in range(2):
        assert (await client.put(url, headers=buyer["headers"])).status_code == 204
    assert [x["id"] for x in (await client.get("/wishlist", headers=buyer["headers"])).json()] == [listing["id"]]
    assert (await client.get("/wishlist", headers=other["headers"])).json() == []
    # another user's DELETE for the same listing touches only that user's (empty) list
    assert (await client.delete(url, headers=other["headers"])).status_code == 204
    assert len((await client.get("/wishlist", headers=buyer["headers"])).json()) == 1
    assert (await client.delete(url, headers=buyer["headers"])).status_code == 204
    assert (await client.get("/wishlist", headers=buyer["headers"])).json() == []


async def test_cart_rules_and_isolation(client, totp_clock):
    seller, buyer, other, listing = await _world(client, totp_clock)
    url = f"/cart/{listing['id']}"
    assert (await client.put(url, headers=buyer["headers"], json={"quantity": 1})).status_code == 204
    assert (await client.put(url, headers=buyer["headers"], json={"quantity": 2})).status_code == 204
    lines = (await client.get("/cart", headers=buyer["headers"])).json()
    assert [(x["listing"]["id"], x["quantity"]) for x in lines] == [(listing["id"], 2)]
    assert (await client.get("/cart", headers=other["headers"])).json() == []
    assert (await client.delete(url, headers=other["headers"])).status_code == 204
    assert len((await client.get("/cart", headers=buyer["headers"])).json()) == 1

    r = await client.put(url, headers=buyer["headers"], json={"quantity": 3})  # stock is 2
    assert r.json()["detail"]["code"] == "insufficient_stock"
    assert (await client.put(url, headers=buyer["headers"], json={"quantity": 0})).status_code == 422
    r = await client.put(url, headers=seller["headers"], json={"quantity": 1})
    assert r.json()["detail"]["code"] == "cannot_buy_own_listing"
    r = await client.put(f"/cart/{uuid.uuid4()}", headers=buyer["headers"], json={"quantity": 1})
    assert r.status_code == 404
    assert (await client.delete(url, headers=buyer["headers"])).status_code == 204
    assert (await client.get("/cart", headers=buyer["headers"])).json() == []


async def test_saved_items_need_sign_in_and_a_user_account(client, totp_clock):
    *_, listing = await _world(client, totp_clock)
    calls = (("get", "/wishlist"), ("get", "/cart"), ("put", f"/wishlist/{listing['id']}"), ("delete", f"/cart/{listing['id']}"))
    for method, url in calls:
        assert (await getattr(client, method)(url)).status_code == 401, url
    # a new student account may save and buy at once (no NID); a delivery account may do neither
    fresh = await h.register(client, totp_clock)
    assert (await client.put(f"/wishlist/{listing['id']}", headers=fresh["headers"])).status_code == 204
    assert (await client.put(f"/cart/{listing['id']}", headers=fresh["headers"], json={"quantity": 1})).status_code == 204
    courier = await h.register(client, totp_clock, account_type="delivery")
    for r in (
        await client.put(f"/wishlist/{listing['id']}", headers=courier["headers"]),
        await client.put(f"/cart/{listing['id']}", headers=courier["headers"], json={"quantity": 1}),
    ):
        assert r.status_code == 403 and r.json()["detail"]["code"] == "account_type_forbidden"
