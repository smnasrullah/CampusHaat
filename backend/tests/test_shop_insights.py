"""A shop's numbers: completed sales in Bangladesh days, what sold, who came back, how long preparing takes."""
import csv
import io
import uuid
from datetime import datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.models import Order, OrderEvent
from app.models.base import utcnow
from app.services.courier import BANGLADESH
from tests import helpers as h
from tests.test_my_listings import buy
from tests.test_shop_console import step


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop, buyer = await h.make_shop(client, totp_clock, admin), await h.register(client, totp_clock)
    listing = await h.make_listing(client, shop, await h.first_institution_id())  # price 450
    await client.patch(f"/listings/{listing['id']}", headers=shop["headers"], json={"quantity": 50})
    return {"admin": admin, "shop": shop, "buyer": buyer, "id": listing["id"]}


async def complete(client, w, buyer: dict, quantity: int = 1) -> str:
    oid = (await buy(client, buyer, w["id"], quantity))["id"]
    for action, body in (("accept", None), ("ready", None), ("handover", {"no_code_reason": "known to us"})):
        r = await step(client, w["shop"], oid, action, body)
        assert r.status_code == 200, r.text
    return oid


async def numbers(client, u, **params) -> dict:
    r = await client.get("/shop/insights", headers=u["headers"], params=params)
    assert r.status_code == 200, r.text
    return r.json()


def today() -> datetime:
    return utcnow().astimezone(BANGLADESH)


async def test_a_new_shop_has_zeros_not_gaps(client, world):
    d = await numbers(client, world["shop"])
    assert (d["revenue"], d["orders"], d["by_status"], d["top_items"], d["prep_minutes"], d["prep_orders"]) == ("0.00", 0, {}, [], None, 0)
    assert d["customers"] == {"total": 0, "repeat": 0, "top": []}
    assert len(d["series"]) == 30 and d["series"][-1] == {"date": today().date().isoformat(), "orders": 0, "revenue": "0.00"}


async def test_sales_are_completed_orders_and_only_mine(client, world, totp_clock):
    await complete(client, world, world["buyer"], 2)
    cancelled = (await buy(client, world["buyer"], world["id"]))["id"]
    await client.post(f"/orders/{cancelled}/cancel", headers=world["buyer"]["headers"], json={"reason": None})
    d = await numbers(client, world["shop"])
    assert (d["revenue"], d["orders"]) == ("900.00", 1)
    assert d["by_status"] == {"completed": 1, "cancelled": 1}
    assert [(i["listing_id"], i["units"], i["revenue"]) for i in d["top_items"]] == [(world["id"], 2, "900.00")]
    other = await h.make_shop(client, totp_clock, world["admin"])
    assert (await numbers(client, other))["orders"] == 0


async def test_a_day_is_a_day_in_bangladesh(client, world):
    oid = await complete(client, world, world["buyer"])
    day = today().date() - timedelta(days=2)
    at = datetime(day.year, day.month, day.day, 2, 0, tzinfo=BANGLADESH)  # still the day before in UTC
    async with SessionLocal() as db:
        await db.execute(update(Order).where(Order.id == uuid.UUID(oid)).values(completed_at=at))
        await db.commit()
    d = await numbers(client, world["shop"])
    assert [s["date"] for s in d["series"] if s["orders"]] == [day.isoformat()]
    home = (await client.get("/dashboard/shop", headers=world["shop"]["headers"])).json()
    assert [s["date"] for s in home["sales_by_day"] if float(s["value"])] == [day.isoformat()]


async def test_weeks_start_on_sunday_and_add_up(client, world):
    await complete(client, world, world["buyer"])
    await complete(client, world, world["buyer"])
    d = await numbers(client, world["shop"], days=90, by="week")
    assert all(datetime.fromisoformat(s["date"]).weekday() == 6 for s in d["series"])
    assert sum(s["orders"] for s in d["series"]) == 2 and d["series"][-1]["revenue"] == "900.00"


async def test_preparing_time_is_accept_to_ready(client, world):
    for minutes in (30, 50):
        oid = await complete(client, world, world["buyer"])
        async with SessionLocal() as db:
            events = (await db.execute(select(OrderEvent).where(OrderEvent.order_id == uuid.UUID(oid)))).scalars().all()
            at = {e.to_status: e for e in events}
            at["ready_for_pickup"].created_at = at["seller_accepted"].created_at + timedelta(minutes=minutes)
            await db.commit()
    d = await numbers(client, world["shop"])
    assert (d["prep_minutes"], d["prep_orders"]) == (40, 2)


async def test_returning_customers_are_a_first_name_and_a_count(client, world, totp_clock):
    once = await h.register(client, totp_clock)
    await complete(client, world, world["buyer"])
    await complete(client, world, world["buyer"])
    await complete(client, world, once)
    c = (await numbers(client, world["shop"]))["customers"]
    assert (c["total"], c["repeat"]) == (2, 1)
    assert c["top"] == [{"first_name": c["top"][0]["first_name"], "orders": 2}] and " " not in c["top"][0]["first_name"]


async def test_the_csv_exports_are_safe_to_open(client, world):
    shop = world["shop"]
    await client.patch(f"/listings/{world['id']}", headers=shop["headers"], json={"title": "=1+1"})
    await complete(client, world, world["buyer"])

    async def sheet(report: str) -> list[list[str]]:
        r = await client.get("/shop/insights.csv", headers=shop["headers"], params={"report": report})
        assert r.status_code == 200 and r.headers["cache-control"] == "no-store" and r.text.startswith("﻿"), r.text
        return list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))

    assert (await sheet("items"))[1][:2] == ["'=1+1", "1"]
    sales = await sheet("sales")
    assert sales[0] == ["date", "orders", "revenue"] and sales[-1] == [today().date().isoformat(), "1", "450.00"]
    assert (await sheet("customers"))[0] == ["first_name", "orders"]


@pytest.mark.parametrize("path", ["/shop/insights", "/shop/insights.csv?report=sales"])
async def test_only_a_shop_sees_them(client, world, path):
    assert (await client.get(path)).status_code == 401
    assert (await client.get(path, headers=world["buyer"]["headers"])).status_code == 403


async def test_odd_periods_and_reports_are_refused(client, world):
    for path in ("/shop/insights?days=10000", "/shop/insights?by=hour", "/shop/insights.csv?report=users"):
        assert (await client.get(path, headers=world["shop"]["headers"])).status_code == 422, path
