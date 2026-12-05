"""What the home page and the university picker read: institutions, category filtering, listings grouped by category."""
import uuid
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import delete, select

from app.core.db import SessionLocal
from app.models import Area, Category, Institution, Listing
from app.models.base import utcnow
from app.models.enums import Condition, ListingStatus
from app.services import readiness
from tests import helpers as h


async def make_seller(client, clock) -> dict:
    admin = await h.make_admin(client, clock)
    seller = await h.register(client, clock)
    await h.verify_user(client, clock, admin, seller)
    return seller


async def category(slug: str) -> Category:
    async with SessionLocal() as db:
        return (await db.execute(select(Category).where(Category.slug == slug))).scalar_one()


async def add(seller_id: str, slug: str | None, n: int = 1, title: str | None = None, **kw) -> None:
    """n listings in a category, written straight to the throwaway test database; later ones are newer."""
    cat = (await category(slug)) if slug else None
    async with SessionLocal() as db:
        for i in range(n):
            db.add(Listing(
                seller_id=uuid.UUID(seller_id), category_id=cat.id if cat else None, kind=cat.kind if cat else "book",
                title=title or f"{slug} item {i}", price=Decimal(100 + i), images=[],
                created_at=utcnow() - timedelta(minutes=100 - i), **{"condition": Condition.GOOD} | kw,
            ))
        await db.commit()


async def grouped(client, **params) -> list[dict]:
    r = await client.get("/listings/by-category", params=params)
    assert r.status_code == 200, r.text
    return r.json()


# ------------------------------------------------------------ institutions
async def test_institutions_after_seeding_support_q_kind_and_limit(client):
    everything = (await client.get("/institutions", params={"limit": 500})).json()
    assert len(everything) >= 1
    assert len((await client.get("/institutions", params={"limit": 3})).json()) == 3

    found = (await client.get("/institutions", params={"q": "dhaka", "limit": 500})).json()
    assert found and len(found) < len(everything)
    assert any("Dhaka" in i["name_en"] for i in found)

    medical = (await client.get("/institutions", params={"kind": "medical_college", "limit": 500})).json()
    assert medical and {i["kind"] for i in medical} == {"medical_college"}
    assert (await client.get("/institutions", params={"q": "no-such-university-xyz"})).json() == []


async def test_name_matches_come_before_matches_by_city_only(client):
    """The picker shows 30: the University of Dhaka must not be crowded out by everything located in Dhaka."""
    rows = (await client.get("/institutions", params={"q": "dhaka", "limit": 30})).json()
    names = [r["name_en"] for r in rows]
    assert "University of Dhaka" in names
    in_name = ["dhaka" in n.lower() for n in names]
    assert in_name == sorted(in_name, reverse=True) and names[0].lower().startswith("dhaka")


async def test_institutions_name_their_district(client):
    rows = (await client.get("/institutions", params={"limit": 500})).json()
    placed = [i for i in rows if i["area_id"]]
    assert placed and all(i["district"] and i["district"]["name_en"] for i in placed)
    one = placed[0]
    async with SessionLocal() as db:
        area = await db.get(Area, uuid.UUID(one["area_id"]))
        while area.level > 2:
            area = await db.get(Area, area.parent_id)
    assert one["district"] == {"name_en": area.name_en, "name_bn": area.name_bn}
    assert (await client.get(f"/institutions/{one['id']}")).json()["district"] == one["district"]


# ------------------------------------------------------------ category filter
async def test_a_parent_category_includes_its_children(client, totp_clock):
    seller = await make_seller(client, totp_clock)
    await add(seller["id"], "medical-books", title="Anatomy")
    await add(seller["id"], "engineering-books", title="Circuits")
    await add(seller["id"], "calculators", title="fx-991")

    async def titles(slug: str) -> set[str]:
        r = await client.get("/listings", params={"category_id": str((await category(slug)).id)})
        return {x["title"] for x in r.json()["items"]}

    assert await titles("books") == {"Anatomy", "Circuits"}
    assert await titles("medical-books") == {"Anatomy"}
    assert await titles("instruments") == {"fx-991"}


# ------------------------------------------------------------ by category
async def test_by_category_is_empty_without_listings(client):
    assert await grouped(client) == []


async def test_by_category_groups_parents_and_children_ordered_by_number_of_listings(client, totp_clock):
    seller = await make_seller(client, totp_clock)
    await add(seller["id"], "medical-books", 3)
    await add(seller["id"], "engineering-books", 1)
    await add(seller["id"], "calculators", 2)
    await add(seller["id"], None, 1)  # no category: belongs to no section
    await add(seller["id"], "law-books", 1, status=ListingStatus.REMOVED)
    await add(seller["id"], "law-books", 1, quantity=0)  # sold out

    sections = await grouped(client, per_category=2)
    assert [(s["category"]["slug"], s["total"]) for s in sections] == [
        ("books", 4), ("medical-books", 3), ("instruments", 2), ("calculators", 2), ("engineering-books", 1),
    ]
    by_slug = {s["category"]["slug"]: [x["title"] for x in s["items"]] for s in sections}
    assert by_slug["medical-books"] == ["medical-books item 2", "medical-books item 1"]  # newest first, limited
    # the parent shows the newest of all its children
    assert by_slug["books"] == ["medical-books item 2", "medical-books item 1"]
    assert by_slug["engineering-books"] == ["engineering-books item 0"]


async def test_by_category_follows_the_quick_filters(client, totp_clock):
    seller = await make_seller(client, totp_clock)
    dhaka = await h.district_id(client, "Dhaka")
    async with SessionLocal() as db:
        inst = (await db.execute(select(Institution).order_by(Institution.name_en).limit(1))).scalar_one()
    await add(seller["id"], "medical-books", title="New in Dhaka", condition=Condition.NEW, area_id=uuid.UUID(dhaka), institution_id=inst.id)
    await add(seller["id"], "calculators", title="Used elsewhere")

    for params in ({"new_or_used": "new"}, {"area_id": dhaka}, {"institution_id": str(inst.id)}):
        sections = await grouped(client, **params)
        assert {x["title"] for s in sections for x in s["items"]} == {"New in Dhaka"}, params
    assert {x["title"] for s in await grouped(client, new_or_used="used") for x in s["items"]} == {"Used elsewhere"}
    assert (await client.get("/listings/by-category", params={"per_category": 0})).status_code == 422
    assert (await client.get("/listings/by-category", params={"per_category": 25})).status_code == 422


async def test_listing_cards_name_the_university_and_district(client, totp_clock):
    seller = await make_seller(client, totp_clock)
    async with SessionLocal() as db:
        inst = (await db.execute(select(Institution).order_by(Institution.name_en).limit(1))).scalar_one()
        upazila = (await db.execute(select(Area).where(Area.level == 3).order_by(Area.slug).limit(1))).scalar_one()
        district = await db.get(Area, upazila.parent_id)
    await add(seller["id"], "calculators", title="Placed", area_id=upazila.id, institution_id=inst.id)

    for item in ((await client.get("/listings")).json()["items"][0], (await grouped(client))[0]["items"][0]):
        assert item["institution"] == {"name_en": inst.name_en, "name_bn": inst.name_bn}
        assert item["district"] == {"name_en": district.name_en, "name_bn": district.name_bn}


async def test_by_category_query_count_does_not_grow(client, totp_clock, count_queries):
    seller = await make_seller(client, totp_clock)
    dhaka = uuid.UUID(await h.district_id(client, "Dhaka"))

    async def statements(sections: int) -> int:
        with count_queries() as seen:
            r = await client.get("/listings/by-category", params={"per_category": 24})
        assert len(r.json()) == sections, r.text
        return len(seen)

    await add(seller["id"], "medical-books", 1, area_id=dhaka)
    few = await statements(2)
    for slug in ("engineering-books", "law-books", "textbooks", "calculators", "musical-instruments"):
        await add(seller["id"], slug, 5, area_id=dhaka)
    many = await statements(8)
    assert many == few and many <= 5, (few, many)  # categories, ranked ids, rows, images, place names


# ------------------------------------------------------------ readiness
async def test_ready_only_with_a_database_and_reference_data(client):
    await h.stamp(readiness.head_revision())  # ready also means migrated
    r = await client.get("http://test/health/ready")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "ready" and body["checks"]["database"] is True
    assert body["checks"]["institutions"] > 0 and body["checks"]["categories"] > 0 and body["checks"]["areas"] > 0

    async with SessionLocal() as db:
        await db.execute(delete(Institution))
        await db.commit()
    r = await client.get("http://test/health/ready")
    assert r.status_code == 503
    assert r.json()["status"] == "not_ready" and r.json()["checks"]["institutions"] == 0
    assert (await client.get("http://test/health")).status_code == 200  # liveness is not readiness


async def test_ready_says_so_when_the_database_is_unreachable(client, monkeypatch):
    from app.services import readiness

    async def down(db):
        raise OSError("connection refused: secret-host:5432")

    monkeypatch.setattr(readiness, "reference_counts", down)
    r = await client.get("http://test/health/ready")
    assert r.status_code == 503 and r.json() == {"status": "not_ready", "checks": {"database": False}}
    assert "secret-host" not in r.text


async def test_startup_warns_when_there_are_no_institutions(caplog):
    from app.services import readiness

    await readiness.warn_if_unseeded()
    assert "institutions" not in caplog.text
    async with SessionLocal() as db:
        await db.execute(delete(Institution))
        await db.commit()
    await readiness.warn_if_unseeded()
    assert any(r.levelname == "WARNING" and "institutions = 0" in r.getMessage() for r in caplog.records)


# ------------------------------------------------------------ signed-out visitor
async def test_refresh_without_a_cookie_is_a_quiet_no_session(client):
    """Every first visit asks. "No session" is a normal answer, not an error in the visitor's console."""
    r = await client.post("/auth/refresh")
    assert r.status_code == 204 and r.content == b"" and "set-cookie" not in r.headers
    r = await client.post("/auth/refresh", headers={"Cookie": "ch_refresh=forged"})
    assert r.status_code == 401


# ------------------------------------------------------------ make doctor
async def test_doctor_fails_loudly_without_api_or_institutions(client):
    """The test database is built without Alembic and no API listens on that port: both must be reported."""
    from app.scripts import doctor

    async with SessionLocal() as db:
        await db.execute(delete(Institution))
        await db.commit()
    rows = await doctor.run("http://127.0.0.1:1")
    found = {what.split(" (")[0].split(" at http")[0]: (ok, detail) for ok, what, detail in rows}
    assert found["API reachable"][0] is False and "make api" in found["API reachable"][1]
    assert found["database reachable"][0] is True
    assert found["migrations at head"][0] is False and "make migrate" in found["migrations at head"][1]
    assert found["institutions: 0"] == (False, "run `make migrate seed`")
    assert found[next(k for k in found if k.startswith("categories:"))][0] is True
