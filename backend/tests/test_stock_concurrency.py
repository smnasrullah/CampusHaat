"""Stock under parallel requests, on PostgreSQL (row locks):
TEST_DATABASE_URL=postgresql+asyncpg://t:t@localhost:55432/ttest pytest tests/test_stock_concurrency.py
"""
import asyncio
import uuid

import pytest
from sqlalchemy import func, select

from app.core.db import SessionLocal, engine
from app.models import Listing, OrderItem, StockMovement
from tests import helpers as h

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(engine.dialect.name != "postgresql", reason="needs TEST_DATABASE_URL (PostgreSQL row locks)"),
]
N = 6


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop = await h.make_shop(client, totp_clock, admin)
    buyers = [await h.register(client, totp_clock) for _ in range(N)]
    uni = await h.first_institution_id()
    return {"shop": shop, "buyers": buyers, "ids": [(await h.make_listing(client, shop, uni))["id"] for _ in range(3)]}


def order(client, buyer, *items):
    return client.post(
        "/orders", headers=h.ik(buyer["headers"]),
        json={"items": [{"listing_id": i, "quantity": q} for i, q in items], "fulfillment": "pickup", "item_payment_method": "cash_at_pickup"},
    )


async def books_balance(lid: str) -> int:
    """The quantity on the shelf, having checked that the history adds up to it."""
    async with SessionLocal() as db:
        key = uuid.UUID(lid)
        quantity = (await db.execute(select(Listing.quantity).where(Listing.id == key))).scalar_one()
        moved = (await db.execute(select(func.coalesce(func.sum(StockMovement.change), 0)).where(StockMovement.listing_id == key))).scalar_one()
    assert quantity == moved >= 0
    return quantity


async def sold_units(lid: str) -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.coalesce(func.sum(OrderItem.quantity), 0)).where(OrderItem.listing_id == uuid.UUID(lid)))).scalar_one()


async def test_parallel_orders_for_the_last_units_never_oversell(client, world):
    lid = world["ids"][0]  # stock 2
    rs = await asyncio.gather(*(order(client, b, (lid, 1)) for b in world["buyers"]))
    assert sorted(r.status_code for r in rs) == [201, 201] + [400] * (N - 2), [r.text for r in rs]
    assert await books_balance(lid) == 0 and await sold_units(lid) == 2


async def test_an_order_and_a_stock_edit_at_once_lose_nothing(client, world):
    lid, shop, buyer = world["ids"][0], world["shop"], world["buyers"][0]
    bought, edited = await asyncio.gather(
        order(client, buyer, (lid, 1)),
        client.patch(f"/listings/{lid}", headers=shop["headers"], json={"quantity": 10, "expected_quantity": 2}),
    )
    assert bought.status_code == 201, bought.text
    assert edited.status_code in (200, 409), edited.text
    # edit first: 10, then one sold. Sale first: the edit saw a stale 2 and was refused.
    assert await books_balance(lid) == (9 if edited.status_code == 200 else 1)


async def test_bulk_and_cancellations_and_orders_do_not_deadlock(client, world):
    ids, shop = world["ids"], world["shop"]
    for lid in ids:
        await client.patch(f"/listings/{lid}", headers=shop["headers"], json={"quantity": 50})
    first = [await order(client, b, *((i, 1) for i in ids)) for b in world["buyers"]]
    assert all(r.status_code == 201 for r in first)
    calls = [client.post(f"/orders/{r.json()['id']}/cancel", headers=b["headers"], json={"reason": None}) for r, b in zip(first, world["buyers"], strict=True)]
    calls += [order(client, b, *((i, 1) for i in reversed(ids))) for b in world["buyers"]]
    calls += [client.post("/listings/bulk", headers=shop["headers"], json={"ids": list(reversed(ids)), "action": a}) for a in ("pause", "resume", "pause")]
    rs = await asyncio.gather(*calls)
    assert all(r.status_code < 500 for r in rs), [r.text for r in rs if r.status_code >= 500]
    for lid in ids:
        assert await books_balance(lid) == 50 - await sold_units(lid) + N  # the N cancelled units came back


async def test_an_order_and_an_import_at_once_lose_nothing(client, world):
    lid, shop, buyer = world["ids"][0], world["shop"], world["buyers"][0]  # stock 2
    sheet = f"id,quantity,stock_at_export\n{lid},10,2\n".encode()
    bought, imported = await asyncio.gather(
        order(client, buyer, (lid, 1)),
        client.post("/shop/import", headers=h.ik(shop["headers"]), files={"file": ("items.csv", sheet, "text/csv")}),
    )
    assert bought.status_code == 201, bought.text
    assert imported.status_code in (200, 400), imported.text
    # import first: 10, then one sold. Sale first: the file's 2 was stale and the import was refused.
    assert await books_balance(lid) == (9 if imported.status_code == 200 else 1)
