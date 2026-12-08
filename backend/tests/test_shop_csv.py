"""CSV in and out of a shop's catalogue: all rows or none, nothing a spreadsheet would run, no sale overwritten."""
import csv
import io
import json
import uuid
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.models import Listing, StockMovement
from app.models.enums import ListingKind
from tests import helpers as h
from tests.test_my_listings import buy


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop, buyer = await h.make_shop(client, totp_clock, admin), await h.register(client, totp_clock)
    listing = await h.make_listing(client, shop, await h.first_institution_id())  # price 450, stock 2
    return {"admin": admin, "shop": shop, "buyer": buyer, "id": listing["id"]}


HEAD = "id,kind,title,condition,price,quantity,stock_at_export"


def sheet(*rows: str, head: str = HEAD) -> bytes:
    return ("\n".join([head, *rows]) + "\n").encode()


async def send(client, u, content: bytes, *, preview: bool = False, key: str | None = None, name: str = "items.csv"):
    path = "/shop/import/preview" if preview else "/shop/import"
    headers = dict(u["headers"]) if preview else {**u["headers"], "Idempotency-Key": key or uuid.uuid4().hex}
    return await client.post(path, headers=headers, files={"file": (name, content, "text/csv")})


async def export(client, u) -> list[dict]:
    r = await client.get("/shop/listings.csv", headers=u["headers"])
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv") and r.headers["cache-control"] == "no-store"
    assert r.text.startswith("﻿")  # so a spreadsheet reads Bangla
    return list(csv.DictReader(io.StringIO(r.text.lstrip("﻿"))))


async def count(shop_id: str) -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(Listing).where(Listing.seller_id == uuid.UUID(shop_id)))).scalar_one()


async def mine(client, u, lid: str) -> dict:
    return (await client.get(f"/listings/{lid}", headers=u["headers"])).json()


async def test_the_export_is_my_catalogue_only(client, world, totp_clock):
    rows = await export(client, world["shop"])
    assert [(r["id"], r["title"], r["price"], r["quantity"], r["stock_at_export"], r["status"]) for r in rows] == [
        (world["id"], "Engineering Mathematics Vol 1", "450.00", "2", "2", "active")
    ]
    other = await h.make_shop(client, totp_clock, world["admin"])
    assert await export(client, other) == []


async def test_nothing_in_the_export_runs_as_a_formula(client, world):
    shop = world["shop"]
    await client.patch(f"/listings/{world['id']}", headers=shop["headers"], json={"title": '=HYPERLINK("http://x","y")', "author": "@SUM(A1)", "publisher": "+1", "brand": "-2"})
    row = (await export(client, shop))[0]
    assert (row["title"], row["author"], row["publisher"], row["brand"]) == ('\'=HYPERLINK("http://x","y")', "'@SUM(A1)", "'+1", "'-2")
    # and the same file imported again changes nothing
    text = (await client.get("/shop/listings.csv", headers=shop["headers"])).content
    r = await send(client, shop, text)
    assert r.status_code == 200 and r.json()["unchanged"] == 1, r.text
    assert (await mine(client, shop, world["id"]))["author"] == "@SUM(A1)"


async def test_preview_says_what_would_happen_and_writes_nothing(client, world):
    shop = world["shop"]
    content = sheet(f"{world['id']},,,,500,2,2", ",book,Gray's Anatomy,new,1200,5,", ",book,x,new,abc,5,")
    r = await send(client, shop, content, preview=True)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["create"], body["update"], body["unchanged"]) == (1, 1, 0)
    assert [(e["row"], e["column"]) for e in body["errors"]] == [(4, "title"), (4, "price")]
    assert await count(shop["id"]) == 1 and (await mine(client, shop, world["id"]))["price"] == "450.00"


async def test_one_bad_row_stops_the_whole_file(client, world):
    shop = world["shop"]
    r = await send(client, shop, sheet(",book,Gray's Anatomy,new,1200,5,", ",book,Atlas,new,-3,5,"))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "csv_has_errors", r.text
    assert await count(shop["id"]) == 1


async def test_new_rows_arrive_paused_with_history(client, world):
    shop = world["shop"]
    r = await send(client, shop, sheet(",book,Gray's Anatomy,new,1200,5,", ",instrument,Stethoscope,new,900,3,"))
    assert r.status_code == 200 and r.json()["create"] == 2, r.text
    rows = {x["title"]: x for x in await export(client, shop)}
    assert rows["Gray's Anatomy"]["status"] == "paused" and rows["Gray's Anatomy"]["quantity"] == "5"
    new = await mine(client, shop, rows["Stethoscope"]["id"])
    assert new["shop_id"] and new["area_id"]  # the shop's own district: couriers can find the pickup
    async with SessionLocal() as db:
        moves = (await db.execute(select(StockMovement.reason, StockMovement.change).where(StockMovement.listing_id == uuid.UUID(new["id"])))).all()
    assert [tuple(m) for m in moves] == [("import", 3)]


async def test_the_same_import_sent_twice_creates_once(client, world):
    shop, key = world["shop"], uuid.uuid4().hex
    content = sheet(",book,Gray's Anatomy,new,1200,5,")
    first, again = await send(client, shop, content, key=key), await send(client, shop, content, key=key)
    assert first.status_code == again.status_code == 200 and first.json() == again.json()
    assert await count(shop["id"]) == 2


async def test_an_old_file_does_not_undo_a_sale(client, world):
    shop, lid = world["shop"], world["id"]
    await buy(client, world["buyer"], lid)  # stock 1; the file below was exported at 2
    # price changed, stock left as exported: the price goes through, the stock stays
    r = await send(client, shop, sheet(f"{lid},,,,500,2,2"))
    assert r.status_code == 200, r.text
    item = await mine(client, shop, lid)
    assert (item["price"], item["quantity"]) == ("500.00", 1)
    # stock changed on top of an out-of-date number: refused
    r = await send(client, shop, sheet(f"{lid},,,,500,7,2"))
    assert r.status_code == 400
    assert [e["code"] for e in r.json()["detail"]["errors"]] == ["stock_changed"]
    assert (await mine(client, shop, lid))["quantity"] == 1


async def test_another_sellers_item_cannot_be_changed_by_id(client, world, totp_clock):
    other = await h.make_shop(client, totp_clock, world["admin"])
    r = await send(client, other, sheet(f"{world['id']},,,,1,9,"), preview=True)
    assert [(e["column"], e["code"]) for e in r.json()["errors"]] == [("id", "unknown_item")]
    assert (await send(client, other, sheet(f"{world['id']},,,,1,9,"))).status_code == 400
    assert (await mine(client, world["shop"], world["id"]))["price"] == "450.00"


@pytest.mark.parametrize("content,name,code", [
    (b"\xff\xfe\x00bad", "items.csv", "csv_unreadable"),
    (b"title\x00,price\n", "items.csv", "csv_unreadable"),
    (b"", "items.csv", "csv_empty"),
    (b"id,title,seller_id\n,a,b\n", "items.csv", "csv_unknown_column"),
    (b"id,title\n" + b",abc\n" * 501, "items.csv", "csv_too_many_rows"),
    (b"id,title\n" + b"x" * (1024 * 1024), "items.csv", "csv_too_large"),
    (b"id,title\n,abc\n", "items.xlsx", "csv_unreadable"),
])
async def test_a_file_that_is_not_our_csv_is_refused(client, world, content, name, code):
    r = await send(client, world["shop"], content, preview=True, name=name)
    assert r.status_code == 400 and r.json()["detail"]["code"] == code, r.text


async def test_status_in_the_file_is_ignored(client, world):
    shop = world["shop"]
    r = await send(client, shop, sheet(",book,Gray's Anatomy,new,1200,5,,active", head=HEAD + ",status"))
    assert r.status_code == 200, r.text
    assert {x["title"]: x["status"] for x in await export(client, shop)}["Gray's Anatomy"] == "paused"


async def test_only_an_approved_shop_imports_or_exports(client, world, totp_clock):
    student = world["buyer"]
    assert (await client.get("/shop/listings.csv", headers=student["headers"])).status_code == 403
    assert (await send(client, student, sheet(",book,Atlas,new,5,1,"))).status_code == 403
    await client.post(f"/admin/applications/{world['shop']['id']}/suspend", headers=world["admin"]["headers"], json={"reason": "checking"})
    assert (await send(client, world["shop"], sheet(",book,Atlas,new,5,1,"))).status_code == 403


def test_the_import_instructions_name_the_kinds_the_server_accepts():
    for lang in ("en", "bn"):
        words = json.loads((Path(__file__).parents[2] / "frontend" / "src" / "i18n" / f"shop.{lang}.json").read_text(encoding="utf-8"))
        rule = words["shop"]["imp"]["rule"]["add"]
        for kind in ListingKind:
            assert kind.value in rule, (lang, kind.value)
