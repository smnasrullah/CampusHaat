"""Phase 23-4 part 3: the admin's support inbox: category and name filters, ages, who to assign."""
from tests import helpers as h
from tests.test_support_inbox import patch, queue
from tests.test_support_reports import report


async def _people(client, clock):
    admin = await h.make_admin(client, clock)
    rahim = await h.register(client, clock, full_name="Rahim Uddin")
    pct = await h.register(client, clock, full_name="Hundred 100% Sure")
    bangla = await h.register(client, clock, full_name="করিম হোসেন")
    r1 = (await report(client, rahim, "The checkout page froze on my phone.", "bug")).json()
    r2 = (await report(client, pct, "I was charged twice for one order.", "payment")).json()
    r3 = (await report(client, bangla, "আমার পার্সেল এখনো আসেনি, দয়া করে দেখুন।", "delivery")).json()
    return admin, r1, r2, r3


async def test_the_queue_filters_by_category(client, totp_clock):
    admin, r1, r2, _ = await _people(client, totp_clock)
    assert [r["id"] for r in await queue(client, admin, category="payment")] == [r2["id"]]
    assert [r["id"] for r in await queue(client, admin, category="bug")] == [r1["id"]]


async def test_the_queue_searches_account_names_only(client, totp_clock):
    admin, r1, r2, r3 = await _people(client, totp_clock)
    assert [r["id"] for r in await queue(client, admin, q="rah")] == [r1["id"]]
    assert [r["id"] for r in await queue(client, admin, q="%")] == [r2["id"]]  # a literal percent sign, not "anything"
    assert [r["id"] for r in await queue(client, admin, q="_")] == []
    assert [r["id"] for r in await queue(client, admin, q="করিম")] == [r3["id"]]
    assert await queue(client, admin, q="froze") == []  # message text is never searched
    r = await client.get("/admin/support/reports", headers=admin["headers"], params={"q": "x" * 61})
    assert r.status_code == 422


async def test_admins_are_listed_for_the_assignee_picker(client, totp_clock):
    admin, r1, _, _ = await _people(client, totp_clock)
    other = await h.make_admin(client, totp_clock, n=9001)
    user = await h.register(client, totp_clock)
    r = await client.get("/admin/admins", headers=admin["headers"])
    assert r.status_code == 200, r.text
    assert {a["id"] for a in r.json()} == {admin["id"], other["id"]}
    assert set(r.json()[0]) == {"id", "full_name"}
    assert (await client.get("/admin/admins", headers=user["headers"])).status_code == 403
    got = await patch(client, admin, r1["id"], assignee_id=other["id"])
    assert got.status_code == 200 and got.json()["assignee_id"] == other["id"]


# ------------------------------------------------------------------ bulk resolve
async def test_reports_are_resolved_in_bulk(client, totp_clock):
    import uuid

    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.models import AuditLog
    from tests.test_notification_places import notices
    admin = await h.make_admin(client, totp_clock)
    a, b, c = [await h.register(client, totp_clock) for _ in range(3)]
    first = (await report(client, a, "The checkout page froze on my phone.", "bug")).json()
    second = (await report(client, b, "I was charged twice for one order.", "payment")).json()
    third = (await report(client, c, "My parcel has not come yet, please check.", "delivery")).json()
    assert (await patch(client, admin, second["id"], assignee_id=admin["id"])).status_code == 200  # in progress
    assert (await patch(client, admin, third["id"], status="resolved")).status_code == 200
    unknown = str(uuid.uuid4())
    ids = [first["id"], second["id"], third["id"], unknown, first["id"]]
    r = await client.post("/admin/support/reports/resolve", headers=admin["headers"], json={"ids": ids})
    assert r.status_code == 200, r.text
    got = r.json()
    assert sorted(got["resolved"]) == sorted([first["id"], second["id"]])
    assert got["already"] == [third["id"]] and got["missing"] == [unknown]
    for who in (a, b, c):
        assert [n["type"] for n in await notices(client, who)].count("support_resolved") == 1  # c's came from the single resolve
    rows = {x["id"]: x for x in await queue(client, admin, status="resolved")}
    assert {first["id"], second["id"], third["id"]} <= set(rows) and rows[first["id"]]["resolved_at"]
    async with SessionLocal() as db:
        meta = (await db.execute(select(AuditLog.meta).where(AuditLog.action == "admin.support_bulk_resolve"))).scalars().all()
    assert meta == [{"resolved": 2, "already": 1, "missing": 1}]


async def test_bulk_resolve_is_bounded_and_admin_only(client, totp_clock):
    import uuid
    admin = await h.make_admin(client, totp_clock)
    user = await h.register(client, totp_clock)
    many = [str(uuid.uuid4()) for _ in range(101)]
    assert (await client.post("/admin/support/reports/resolve", headers=admin["headers"], json={"ids": many})).status_code == 422
    assert (await client.post("/admin/support/reports/resolve", headers=admin["headers"], json={"ids": []})).status_code == 422
    assert (await client.post("/admin/support/reports/resolve", headers=user["headers"], json={"ids": many[:1]})).status_code == 403
