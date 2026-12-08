"""My listings: what the seller sees and may do with their own posts (Phase 23-1)."""
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.core.storage import get_storage
from app.models import Listing, Notification
from app.models.base import utcnow
from app.services import listings
from tests import helpers as h


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    seller, buyer = await h.register(client, totp_clock), await h.register(client, totp_clock)
    uni = await h.first_institution_id()
    listing = await h.make_listing(client, seller, uni)  # price 450, stock 2
    return {"admin": admin, "seller": seller, "buyer": buyer, "id": listing["id"], "uni": uni}


async def mine(client, u, **params) -> dict:
    r = await client.get("/listings/mine", headers=u["headers"], params=params)
    assert r.status_code == 200, r.text
    return r.json()


async def act(client, u, lid: str, action: str):
    return await client.post(f"/listings/{lid}/{action}", headers=u["headers"])


async def buy(client, u, lid: str, quantity: int = 1) -> dict:
    r = await client.post(
        "/orders", headers=h.ik(u["headers"]),
        json={"items": [{"listing_id": lid, "quantity": quantity}], "fulfillment": "pickup", "item_payment_method": "cash_at_pickup"},
    )
    assert r.status_code == 201, r.text
    return r.json()


async def cancel(client, u, order_id: str) -> None:
    r = await client.post(f"/orders/{order_id}/cancel", headers=u["headers"], json={"reason": None})
    assert r.status_code == 200, r.text


async def detail(client, lid: str, u: dict | None = None) -> int:
    return (await client.get(f"/listings/{lid}", headers=u["headers"] if u else {})).status_code


async def photo(client, u, lid: str) -> dict:
    r = await client.post(f"/listings/{lid}/images", headers=u["headers"], files={"file": ("p.png", h.png(), "image/png")})
    assert r.status_code == 201, r.text
    return r.json()


async def test_mine_lists_only_my_posts_with_counts_and_summary(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    await h.make_listing(client, buyer, world["uni"])  # somebody else's
    await buy(client, buyer, lid)
    assert (await client.put(f"/wishlist/{lid}", headers=buyer["headers"])).status_code == 204

    page = await mine(client, seller)
    assert page["total"] == 1
    row = page["items"][0]
    assert (row["id"], row["status"], row["quantity"]) == (lid, "active", 1)
    assert (row["orders_count"], row["open_orders"], row["wishlist_count"], row["view_count"]) == (1, 1, 1, 0)
    assert row["removed_reason"] is None and row["updated_at"]
    assert page["summary"] == {"active": 1, "stock_value": "450.00", "orders_in_progress": 1, "needs_attention": 1}  # no photo yet


async def test_mine_filters_searches_and_sorts(client, world):
    seller, lid = world["seller"], world["id"]
    cheap = await h.make_listing(client, seller, world["uni"], price="10.00")
    await client.patch(f"/listings/{cheap['id']}", headers=seller["headers"], json={"title": "Dissecting kit"})
    assert (await act(client, seller, cheap["id"], "pause")).status_code == 200

    assert [r["id"] for r in (await mine(client, seller, status="paused"))["items"]] == [cheap["id"]]
    assert [r["id"] for r in (await mine(client, seller, q="dissect"))["items"]] == [cheap["id"]]
    assert [r["id"] for r in (await mine(client, seller, sort="price_asc"))["items"]] == [cheap["id"], lid]
    assert [r["id"] for r in (await mine(client, seller, sort="price_desc"))["items"]] == [lid, cheap["id"]]
    assert (await client.get("/listings/mine", headers=seller["headers"], params={"status": "nonsense"})).status_code == 422


async def test_mine_needs_a_seller_account(client, world, totp_clock):
    assert (await client.get("/listings/mine")).status_code == 401
    assert (await client.get("/listings/mine", headers=world["admin"]["headers"])).status_code == 403


async def test_mine_query_count_does_not_grow_with_listings(client, world, count_queries):
    seller = world["seller"]
    with count_queries() as one:
        await mine(client, seller)
    for _ in range(4):
        await h.make_listing(client, seller, world["uni"])
    with count_queries() as five:
        await mine(client, seller)
    assert len(five) == len(one), five


async def test_pause_hides_the_listing_and_resume_brings_it_back(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    r = await act(client, seller, lid, "pause")
    assert r.status_code == 200 and r.json()["status"] == "paused"
    assert await detail(client, lid) == 404  # guest
    assert await detail(client, lid, buyer) == 404  # another member
    assert await detail(client, lid, seller) == 200
    assert (await client.get("/listings", headers=buyer["headers"])).json()["total"] == 0
    r = await client.put(f"/cart/{lid}", headers=buyer["headers"], json={"quantity": 1})
    assert r.json()["detail"]["code"] == "listing_unavailable"

    assert (await act(client, seller, lid, "resume")).json()["status"] == "active"
    assert await detail(client, lid, buyer) == 200


async def test_nobody_else_can_act_on_my_listing(client, world):
    other, lid = world["buyer"], world["id"]
    for action in ("pause", "resume", "mark-sold", "duplicate", "restore"):
        r = await act(client, other, lid, action)
        assert r.status_code == 403 and r.json()["detail"]["code"] == "not_your_listing", action
        assert (await client.post(f"/listings/{lid}/{action}")).status_code == 401, action
    assert (await client.delete(f"/listings/{lid}", headers=other["headers"])).status_code == 403
    r = await client.post("/listings/bulk", headers=other["headers"], json={"ids": [lid], "action": "pause"})
    assert r.json()["results"] == [{"id": lid, "ok": False, "code": "not_your_listing"}]


async def test_mark_sold_stays_sold_when_an_order_is_cancelled_later(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    order = await buy(client, buyer, lid)
    r = await act(client, seller, lid, "mark-sold")
    assert r.json()["status"] == "sold" and r.json()["quantity"] == 0
    await cancel(client, buyer, order["id"])
    row = (await mine(client, seller))["items"][0]
    assert (row["status"], row["quantity"]) == ("sold", 1)  # the unit came back, the seller's decision stands
    assert (await act(client, seller, lid, "resume")).json()["status"] == "active"


async def test_selling_out_by_orders_still_reactivates_on_cancel(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    order = await buy(client, buyer, lid, quantity=2)
    assert (await mine(client, seller))["items"][0]["status"] == "sold"
    await cancel(client, buyer, order["id"])
    assert (await mine(client, seller))["items"][0]["status"] == "active"


async def test_stock_edits_keep_status_and_stock_in_step(client, world):
    seller, lid = world["seller"], world["id"]
    patch = lambda body: client.patch(f"/listings/{lid}", headers=seller["headers"], json=body)  # noqa: E731
    assert (await patch({"quantity": -1})).status_code == 422
    assert (await patch({"quantity": 0})).json()["status"] == "sold"
    r = await act(client, seller, lid, "resume")
    assert r.json()["detail"]["code"] == "insufficient_stock"
    assert (await patch({"quantity": 3})).json()["status"] == "active"


async def test_patch_cannot_revive_a_deleted_listing(client, world):
    seller, lid = world["seller"], world["id"]
    assert (await client.delete(f"/listings/{lid}", headers=seller["headers"])).status_code == 204
    for body in ({"status": "active"}, {"price": "1.00"}):
        r = await client.patch(f"/listings/{lid}", headers=seller["headers"], json=body)
        assert r.json()["detail"]["code"] == "listing_unavailable", body


async def test_deleted_listing_is_gone_for_everyone_but_can_be_restored(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    image = await photo(client, seller, lid)
    assert (await client.put(f"/wishlist/{lid}", headers=buyer["headers"])).status_code == 204
    assert (await client.delete(f"/listings/{lid}", headers=seller["headers"])).status_code == 204

    assert await detail(client, lid) == 404 and await detail(client, lid, buyer) == 404
    assert await detail(client, lid, seller) == 200  # the seller can still look at what they may restore
    assert (await client.get("/wishlist", headers=buyer["headers"])).json() == []
    assert (await mine(client, seller))["total"] == 0
    assert [r["id"] for r in (await mine(client, seller, status="deleted"))["items"]] == [lid]

    r = await act(client, seller, lid, "restore")
    assert r.status_code == 200 and r.json()["status"] == "active"  # back as it was
    assert r.json()["images"] == [image]


async def test_delete_is_refused_while_an_order_is_open(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    order = await buy(client, buyer, lid)
    r = await client.delete(f"/listings/{lid}", headers=seller["headers"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "listing_has_open_orders"
    await cancel(client, buyer, order["id"])
    assert (await client.delete(f"/listings/{lid}", headers=seller["headers"])).status_code == 204


async def test_photos_of_a_deleted_listing_go_after_30_days(client, world, monkeypatch):
    seller, lid = world["seller"], world["id"]
    image = await photo(client, seller, lid)
    await client.delete(f"/listings/{lid}", headers=seller["headers"])
    async with SessionLocal() as db:
        assert await listings.purge_deleted(db) == 0
    later = utcnow() + listings.RESTORE_FOR + timedelta(minutes=1)
    monkeypatch.setattr(listings, "utcnow", lambda: later)
    async with SessionLocal() as db:
        assert await listings.purge_deleted(db) == 1
    with pytest.raises(FileNotFoundError):
        await get_storage().get_stream(image["url"].split("/media/")[1])
    r = await act(client, seller, lid, "restore")
    assert r.json()["detail"]["code"] == "listing_unavailable"


async def test_duplicate_makes_a_paused_copy_with_its_own_photos(client, world):
    seller, lid = world["seller"], world["id"]
    image = await photo(client, seller, lid)
    r = await act(client, seller, lid, "duplicate")
    assert r.status_code == 201, r.text
    copy = r.json()
    assert copy["id"] != lid and copy["status"] == "paused" and copy["title"] == "Engineering Mathematics Vol 1"
    assert copy["images"][0]["url"] != image["url"]
    await client.delete(f"/listings/{lid}", headers=seller["headers"])
    assert (await client.get(copy["images"][0]["url"].removeprefix("/api/v1"))).status_code == 200


async def test_bulk_reports_each_listing(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    second = (await h.make_listing(client, seller, world["uni"]))["id"]
    await buy(client, buyer, lid)
    missing = str(uuid.uuid4())
    r = await client.post("/listings/bulk", headers=seller["headers"], json={"ids": [lid, second, missing], "action": "delete"})
    assert r.status_code == 200, r.text
    assert r.json()["results"] == [
        {"id": lid, "ok": False, "code": "listing_has_open_orders"},
        {"id": second, "ok": True, "code": None},
        {"id": missing, "ok": False, "code": "listing_not_found"},
    ]
    too_many = {"ids": [str(uuid.uuid4()) for _ in range(51)], "action": "pause"}
    assert (await client.post("/listings/bulk", headers=seller["headers"], json=too_many)).status_code == 422


async def test_admin_removal_shows_the_reason_and_the_seller_cannot_undo_it(client, world):
    admin, seller, buyer, lid = world["admin"], world["seller"], world["buyer"], world["id"]
    url = f"/admin/listings/{lid}/remove"
    assert (await client.post(url, headers=seller["headers"], json={"reason": "nice try"})).status_code == 403
    assert (await client.post(url, headers=admin["headers"], json={"reason": "x"})).status_code == 422
    assert (await client.post(url, headers=admin["headers"], json={"reason": "Copied textbook scan"})).status_code == 204

    row = (await mine(client, seller))["items"][0]
    assert (row["status"], row["removed_reason"]) == ("removed", "Copied textbook scan")
    assert await detail(client, lid, buyer) == 404
    for action in ("pause", "resume", "mark-sold", "duplicate", "restore"):
        assert (await act(client, seller, lid, action)).json()["detail"]["code"] == "listing_unavailable", action
    assert (await client.delete(f"/listings/{lid}", headers=seller["headers"])).json()["detail"]["code"] == "listing_unavailable"
    r = await client.patch(f"/listings/{lid}", headers=seller["headers"], json={"status": "active"})
    assert r.json()["detail"]["code"] == "listing_unavailable"

    async with SessionLocal() as db:
        note = (await db.execute(select(Notification).where(Notification.type == "listing_removed"))).scalar_one()
        assert str(note.user_id) == seller["id"] and (note.target_kind, str(note.target_id)) == ("listing", lid)
    opened = await client.post(f"/notifications/{note.id}/open", headers=seller["headers"])
    assert opened.json()["route"] == f"/app/listings?item={lid}", opened.text

    assert (await client.post(f"/admin/listings/{lid}/restore", headers=admin["headers"])).status_code == 204
    row = (await mine(client, seller))["items"][0]
    assert (row["status"], row["removed_reason"]) == ("paused", None)


async def test_stock_cannot_go_negative_in_the_database(client, world):
    from sqlalchemy.exc import IntegrityError

    async with SessionLocal() as db:
        row = (await db.execute(select(Listing).where(Listing.id == uuid.UUID(world["id"])))).scalar_one()
        row.quantity = -1
        with pytest.raises(IntegrityError):
            await db.commit()


async def test_every_detail_can_be_edited_and_optional_ones_cleared(client, world):
    seller, lid = world["seller"], world["id"]
    patch = lambda body: client.patch(f"/listings/{lid}", headers=seller["headers"], json=body)  # noqa: E731
    r = await patch({"publisher": "Kamrul", "course_code": "MATH 101", "department": "EEE", "edition": "3rd"})
    assert r.status_code == 200, r.text
    assert (r.json()["publisher"], r.json()["course_code"], r.json()["department"], r.json()["edition"]) == ("Kamrul", "MATH 101", "EEE", "3rd")
    r = await patch({"author": None, "publisher": None})
    assert r.json()["author"] is None and r.json()["publisher"] is None and r.json()["course_code"] == "MATH 101"
    r = await patch({"title": None, "price": None})  # these cannot be cleared: left as they were
    assert r.status_code == 200 and r.json()["title"] == "Engineering Mathematics Vol 1" and r.json()["price"] == "450.00"


@pytest.mark.parametrize("field,length", [("department", 121), ("course_code", 41), ("author", 201), ("isbn", 21), ("edition", 61), ("publisher", 161), ("brand", 121)])
async def test_over_long_details_are_refused_not_stored(client, world, field, length):
    seller, lid = world["seller"], world["id"]
    long = "x" * length
    assert (await client.patch(f"/listings/{lid}", headers=seller["headers"], json={field: long})).status_code == 422
    body = {"kind": "book", "title": "Physics", "condition": "good", "price": "10", field: long}
    assert (await client.post("/listings", headers=seller["headers"], json=body)).status_code == 422


async def test_mine_can_show_one_item_and_never_someone_elses(client, world):
    seller, lid = world["seller"], world["id"]
    await h.make_listing(client, seller, world["uni"])
    theirs = (await h.make_listing(client, world["buyer"], world["uni"]))["id"]
    assert [r["id"] for r in (await mine(client, seller, item=lid))["items"]] == [lid]
    assert (await mine(client, seller, item=theirs))["items"] == []
