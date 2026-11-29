"""Reference data: official counts, permanent slugs, idempotent seed, upgrade of an already seeded database."""
import json
import os
import subprocess
import sys
from collections import Counter
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.models import Area, Category, Institution
from app.seed.seed import DATA, LEGACY_SOURCE, seed_reference

from . import helpers as h

BACKEND = Path(__file__).parent.parent
ROWS = json.loads((DATA / "institutions.json").read_text(encoding="utf-8"))
NOTHING = {"areas": 0, "institutions": 0, "categories": 0, "updated": 0}


async def snapshot() -> dict:
    async with SessionLocal() as db:
        counts = {m.__tablename__: (await db.execute(select(func.count()).select_from(m))).scalar_one() for m in (Area, Institution, Category)}
        columns = (Institution.slug, Institution.name_en, Institution.area_id, Institution.is_active, Institution.updated_at)
        rows = (await db.execute(select(*columns))).all()
    return {"counts": counts, "rows": sorted(tuple(map(str, r)) for r in rows)}


async def institution(db, slug: str) -> Institution:
    return (await db.execute(select(Institution).where(Institution.slug == slug))).scalar_one()


async def area_id(db, slug: str):
    return (await db.execute(select(Area.id).where(Area.slug == slug))).scalar_one()


def test_counts_match_official_totals():
    listed = Counter(r["kind"] for r in ROWS if not r["source"].startswith("unlisted"))
    # UGC public list (61) = public + the two affiliating universities; international omits South Asian University.
    assert listed["public_university"] + listed["special_university"] == 61
    assert listed["private_university"] == 117
    assert listed["international_university"] == 2
    assert listed["medical_college"] == 37 + 66 + 7
    assert listed["dental_college"] == 15
    assert len(ROWS) == 310


def test_every_row_is_complete_and_no_published_slug_is_lost():
    slugs = [r["slug"] for r in ROWS]
    assert len(slugs) == len(set(slugs))
    legacy = (Path(__file__).parent / "legacy_institution_slugs.txt").read_text(encoding="utf-8").split()
    assert len(legacy) == 284 and set(legacy) <= set(slugs)
    for r in ROWS:
        assert all(r[k] for k in ("name_en", "slug", "kind", "ownership", "district", "source")), r["slug"]
        assert {"name_bn", "website", "is_active"} <= r.keys()
        assert r["website"] is None or r["website"].startswith(("http://", "https://"))


async def test_every_institution_has_a_district():
    async with SessionLocal() as db:
        areas = {a.id: a for a in (await db.execute(select(Area))).scalars()}
        assert Counter(a.level for a in areas.values()) == {1: 8, 2: 64, 3: 551}
        for inst in (await db.execute(select(Institution))).scalars():
            area = areas[inst.area_id]
            while area.level > 2:
                area = areas[area.parent_id]
            assert area.level == 2, inst.slug
        assert {areas[a.parent_id].level for a in areas.values() if a.level == 3} == {2}


async def test_seed_twice_changes_nothing():
    before = await snapshot()  # the fixture has already seeded once
    async with SessionLocal() as db:
        assert await seed_reference(db) == NOTHING
    assert await snapshot() == before


async def test_seed_keeps_admin_edits():
    async with SessionLocal() as db:
        district = await area_id(db, "dhaka-dhaka")
        inst = await institution(db, "university-of-dhaka")
        inst.name_en, inst.name_bn, inst.is_active, inst.area_id = "Edited", "সম্পাদিত", False, district
        await db.commit()
    async with SessionLocal() as db:
        assert await seed_reference(db) == NOTHING
        inst = await institution(db, "university-of-dhaka")
        assert (inst.name_en, inst.name_bn, inst.is_active, inst.area_id) == ("Edited", "সম্পাদিত", False, district)


async def test_seed_upgrades_legacy_rows_once():
    async with SessionLocal() as db:
        inst = await institution(db, "jahangirnagar-university")
        upazila = inst.area_id
        inst.area_id, inst.name_bn, inst.website, inst.source = await area_id(db, "dhaka-dhaka"), None, None, LEGACY_SOURCE
        await db.commit()
    async with SessionLocal() as db:
        assert await seed_reference(db) == {**NOTHING, "updated": 1}
        inst = await institution(db, "jahangirnagar-university")
        assert inst.area_id == upazila and inst.name_bn and inst.website and inst.source != LEGACY_SOURCE
    async with SessionLocal() as db:
        assert await seed_reference(db) == NOTHING


async def test_area_filter_includes_levels_below(client):
    async def slugs(slug: str) -> set[str]:
        async with SessionLocal() as db:
            wanted = await area_id(db, slug)
        r = await client.get("/institutions", params={"area_id": str(wanted), "limit": 500})
        return {i["slug"] for i in r.json()}

    savar = await slugs("dhaka-dhaka-savar")
    assert "jahangirnagar-university" in savar and "university-of-dhaka" not in savar
    assert savar < await slugs("dhaka-dhaka") < await slugs("dhaka")


async def test_inactive_institution_is_hidden_and_cannot_be_registered(client):
    assert (await client.get("/institutions", params={"q": "Queens University"})).json() == []
    async with SessionLocal() as db:
        inactive = str((await institution(db, "queens-university")).id)
    r = await client.post(
        "/auth/register",
        json={
            "email": "user1@example.com", "phone": "01710000001", "password": h.PASSWORD, "full_name": "Test User",
            "profession": "student", "institution_id": inactive, "accept_terms": True,
        },
    )
    assert r.status_code in (400, 404), r.text


async def test_admin_adds_institution_with_validated_fields(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)

    async def post(**fields):
        body = {"name_en": "Added By Admin", "kind": "dental_college", **fields}
        return await client.post("/admin/institutions", headers=admin["headers"], json=body)

    assert (await post(website="javascript:alert(1)")).status_code == 422
    assert (await post(kind="nonsense")).status_code == 422
    r = await post(website="https://example.edu.bd")
    assert r.status_code == 201, r.text
    assert r.json()["website"] == "https://example.edu.bd"


def test_migrations_upgrade_a_previously_seeded_database(tmp_path):
    """0001 + old-style rows -> head: renames and deactivations apply, admin rows are untouched."""
    db_file = tmp_path / "old.db"
    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{db_file}"}

    def alembic(revision: str) -> None:
        subprocess.run([sys.executable, "-m", "alembic", "upgrade", revision], cwd=BACKEND, env=env, check=True, capture_output=True)

    alembic("0001")
    engine = sa.create_engine(f"sqlite:///{db_file}")
    insert = sa.text(
        "insert into institutions (id, name_en, kind, slug, source, is_active, created_at, updated_at)"
        " values (:id, :name, :kind, :slug, :source, 1, '2026-01-01', '2026-01-01')"
    )
    rows = [
        ("1", "Brac University", "private_university", "brac-university", LEGACY_SOURCE),
        ("2", "Queens University", "private_university", "queens-university", LEGACY_SOURCE),
        ("3", "Military Institute of Science and Technology", "public_university", "military-institute-of-science-and-technology", LEGACY_SOURCE),
        ("4", "Asa University Bangladesh", "private_university", "asa-university-bangladesh", "admin"),
    ]
    with engine.begin() as conn:
        for key, name, kind, slug, source in rows:
            conn.execute(insert, {"id": key.zfill(32), "name": name, "kind": kind, "slug": slug, "source": source})
    alembic("head")
    with engine.connect() as conn:
        result = conn.execute(sa.text("select slug, name_en, kind, is_active from institutions"))
        got = {slug: (name, kind, bool(active)) for slug, name, kind, active in result}
    engine.dispose()
    assert got["brac-university"] == ("BRAC University", "private_university", True)
    assert got["queens-university"][2] is False
    assert got["military-institute-of-science-and-technology"][1] == "special_university"
    assert got["asa-university-bangladesh"][0] == "Asa University Bangladesh"
