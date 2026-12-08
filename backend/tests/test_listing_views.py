"""Listing views: at most one per visitor per day, nothing that identifies the visitor stored, not inflatable."""
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Listing, ListingViewDay
from app.models.base import utcnow
from app.services import listings
from tests import helpers as h


@pytest.fixture
async def world(client, totp_clock):
    seller, buyer = await h.register(client, totp_clock), await h.register(client, totp_clock)
    listing = await h.make_listing(client, seller, await h.first_institution_id())
    return seller, buyer, listing["id"]


async def see(client, lid: str, u: dict | None = None, ua: str = "Firefox") -> int:
    return (await client.post(f"/listings/{lid}/view", headers={"User-Agent": ua, **(u["headers"] if u else {})})).status_code


async def views(client, seller) -> int:
    return (await client.get("/listings/mine", headers=seller["headers"])).json()["items"][0]["view_count"]


async def test_one_view_per_visitor_per_day(client, world, monkeypatch):
    seller, buyer, lid = world
    for _ in range(3):
        assert await see(client, lid, buyer) == 204
        assert await see(client, lid) == 204
    assert await views(client, seller) == 2
    tomorrow = utcnow() + timedelta(days=1)
    monkeypatch.setattr(listings, "utcnow", lambda: tomorrow)
    await see(client, lid, buyer)
    assert await views(client, seller) == 3


async def test_the_sellers_own_visit_does_not_count(client, world):
    seller, _, lid = world
    await see(client, lid, seller)
    assert await views(client, seller) == 0


async def test_changing_the_browser_name_cannot_inflate_forever(client, world):
    seller, _, lid = world
    for i in range(listings.VIEWS_PER_ADDRESS + 15):
        assert await see(client, lid, ua=f"bot {i}") == 204  # never an error: the page does not care
    assert await views(client, seller) == listings.VIEWS_PER_ADDRESS


async def test_a_view_does_not_touch_updated_at_and_stores_no_identity(client, world):
    seller, buyer, lid = world
    before = (await client.get("/listings/mine", headers=seller["headers"])).json()["items"][0]["updated_at"]
    await see(client, lid, buyer, ua="Very Particular Browser")
    after = (await client.get("/listings/mine", headers=seller["headers"])).json()["items"][0]["updated_at"]
    assert after == before
    async with SessionLocal() as db:
        row = (await db.execute(select(ListingViewDay))).scalar_one()
    assert len(row.visitor) == 64 and buyer["id"].replace("-", "") not in row.visitor
    assert set(ListingViewDay.__table__.columns.keys()) == {"id", "listing_id", "day", "visitor"}


async def test_hidden_and_unknown_listings_are_not_counted(client, world):
    seller, buyer, lid = world
    await client.post(f"/listings/{lid}/pause", headers=seller["headers"])
    assert await see(client, lid, buyer) == 204
    assert await see(client, "00000000-0000-0000-0000-000000000000") == 204
    async with SessionLocal() as db:
        assert (await db.execute(select(Listing.view_count))).scalar_one() == 0


async def test_old_view_rows_are_purged(client, world, monkeypatch):
    _, buyer, lid = world
    await see(client, lid, buyer)
    later = utcnow() + timedelta(days=3)
    monkeypatch.setattr(listings, "utcnow", lambda: later)
    async with SessionLocal() as db:
        assert await listings.purge_views(db) == 1
        assert (await db.execute(select(ListingViewDay))).first() is None
