"""Admin Inbox -> Reports (Phase 19-3): the queue of "Report to admin" tickets with status, assignee and counts.
The list never carries message text; opening the chat (audited, tested in test_messenger) is how an admin reads it."""
import uuid

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, SupportReport
from tests import helpers as h
from tests.test_chat import code
from tests.test_support_reports import report

ROW_KEYS = {
    "id", "conversation_id", "account_id", "account_name", "account_type", "category", "status", "assignee_id", "assignee_name",
    "created_at", "updated_at", "resolved_at",
}


async def queue(client, admin, **params) -> list[dict]:
    r = await client.get("/admin/support/reports", headers=admin["headers"], params=params)
    assert r.status_code == 200, r.text
    return r.json()


async def patch(client, admin, rid: str, **body):
    return await client.patch(f"/admin/support/reports/{rid}", headers=admin["headers"], json=body)


async def setup(client, clock):
    admin = await h.make_admin(client, clock)
    a, b = await h.register(client, clock), await h.register(client, clock)
    first = (await report(client, a, "The checkout page froze on my phone.", "bug")).json()
    second = (await report(client, b, "I was charged twice for one order.", "payment")).json()
    return admin, a, b, first, second


# ------------------------------------------------------------------ access
async def test_only_admins_reach_the_queue(client, totp_clock):
    admin, a, _, first, _ = await setup(client, totp_clock)
    shop = await h.make_shop(client, totp_clock, admin)
    for path in ("/admin/support/reports", "/admin/support/reports/counts"):
        assert (await client.get(path)).status_code == 401
        for who in (a, shop):
            assert (await client.get(path, headers=who["headers"])).status_code == 403
    for who in (a, shop):
        assert (await patch(client, who, first["id"], status="resolved")).status_code == 403
    assert (await client.patch(f"/admin/support/reports/{first['id']}", json={"status": "resolved"})).status_code == 401
    assert (await patch(client, admin, str(uuid.uuid4()), status="resolved")).status_code == 404


# -------------------------------------------------------------------- list
async def test_the_list_shows_who_what_and_state_but_no_text(client, totp_clock):
    admin, a, b, first, second = await setup(client, totp_clock)
    rows = await queue(client, admin)
    assert [r["id"] for r in rows] == [second["id"], first["id"]]  # newest first
    assert all(set(r) == ROW_KEYS for r in rows)
    by = {r["id"]: r for r in rows}
    assert by[first["id"]]["account_id"] == a["id"] and by[first["id"]]["category"] == "bug" and by[first["id"]]["status"] == "open"
    assert by[first["id"]]["account_type"] == "user" and by[first["id"]]["account_name"] == "Test User " + a["email"][4:].split("@")[0]
    assert by[first["id"]]["assignee_id"] is None and by[first["id"]]["conversation_id"] == first["conversation_id"]
    assert "froze" not in str(rows) and "charged" not in str(rows)


async def test_filters_and_counts(client, totp_clock):
    admin, a, b, first, second = await setup(client, totp_clock)
    other = await h.make_admin(client, totp_clock, n=9001)
    assert (await patch(client, admin, first["id"], status="in_progress", assignee_id=admin["id"])).status_code == 200
    assert (await patch(client, other, second["id"], status="resolved")).status_code == 200
    assert [r["id"] for r in await queue(client, admin, status="open")] == []
    assert [r["id"] for r in await queue(client, admin, status="in_progress")] == [first["id"]]
    assert [r["id"] for r in await queue(client, admin, status="resolved")] == [second["id"]]
    assert [r["id"] for r in await queue(client, admin, assignee="me")] == [first["id"]]
    assert [r["id"] for r in await queue(client, other, assignee="me")] == []
    assert [r["id"] for r in await queue(client, admin, assignee="none")] == [second["id"]]
    assert (await client.get("/admin/support/reports/counts", headers=admin["headers"])).json() == {"open": 0, "in_progress": 1, "resolved": 1}
    assert (await client.get("/admin/support/reports", headers=admin["headers"], params={"status": "nonsense"})).status_code == 422


async def test_the_list_costs_the_same_number_of_queries_for_one_report_or_many(client, totp_clock, count_queries):
    admin, *_ = await setup(client, totp_clock)
    with count_queries() as few:
        await queue(client, admin)
    for i in range(4):
        who = await h.register(client, totp_clock)
        await report(client, who, f"Another problem number {i}, described here.")
    with count_queries() as many:
        assert len(await queue(client, admin)) == 6
    assert len(many) == len(few)


# ------------------------------------------------------------------- patch
async def test_assigning_starts_the_work_and_resolving_stamps_who_and_when(client, totp_clock):
    admin, a, _, first, _ = await setup(client, totp_clock)
    r = await patch(client, admin, first["id"], assignee_id=admin["id"])
    assert r.status_code == 200 and r.json()["status"] == "in_progress" and r.json()["assignee_id"] == admin["id"] and r.json()["assignee_name"]
    r = await patch(client, admin, first["id"], status="resolved")
    assert r.json()["status"] == "resolved" and r.json()["resolved_at"] and r.json()["assignee_id"] == admin["id"]
    async with SessionLocal() as db:
        row = (await db.execute(select(SupportReport).where(SupportReport.id == uuid.UUID(first["id"])))).scalar_one()
        assert str(row.resolved_by) == admin["id"]
    r = await patch(client, admin, first["id"], status="open")  # reopened
    assert r.json()["status"] == "open" and r.json()["resolved_at"] is None
    r = await patch(client, admin, first["id"], assignee_id=None)  # explicit null clears the assignee
    assert r.json()["assignee_id"] is None
    assert (await patch(client, admin, first["id"])).status_code == 422  # nothing to change


async def test_the_assignee_must_be_an_admin(client, totp_clock):
    admin, a, _, first, _ = await setup(client, totp_clock)
    r = await patch(client, admin, first["id"], assignee_id=a["id"])
    assert r.status_code == 400 and code(r) == "assignee_not_admin"
    r = await patch(client, admin, first["id"], assignee_id=str(uuid.uuid4()))
    assert r.status_code == 400 and code(r) == "assignee_not_admin"
    other = await h.make_admin(client, totp_clock, n=9002)
    assert (await patch(client, admin, first["id"], assignee_id=other["id"])).json()["assignee_id"] == other["id"]  # handing over is fine


async def test_every_change_is_audited_without_text(client, totp_clock):
    admin, a, _, first, _ = await setup(client, totp_clock)
    await patch(client, admin, first["id"], assignee_id=admin["id"])
    await patch(client, admin, first["id"], status="resolved")
    async with SessionLocal() as db:
        rows = (await db.execute(select(AuditLog).where(AuditLog.action == "admin.support_report_update").order_by(AuditLog.created_at))).scalars().all()
    assert len(rows) == 2 and all(r.target_id == first["id"] and r.actor_id == uuid.UUID(admin["id"]) for r in rows)
    assert rows[0].meta["assignee_id"] == admin["id"] and rows[1].meta["status"] == "resolved"
    assert "froze" not in str([r.meta for r in rows])


# ----------------------------------------------------------- replying moves it
async def test_the_first_admin_reply_takes_an_open_report_and_never_steals_one(client, totp_clock):
    admin, a, b, first, second = await setup(client, totp_clock)
    other = await h.make_admin(client, totp_clock, n=9003)
    r = await client.post(f"/admin/support/{first['conversation_id']}/messages", headers=admin["headers"], json={"body": "We are looking."})
    assert r.status_code == 201
    row = next(x for x in await queue(client, admin) if x["id"] == first["id"])
    assert row["status"] == "in_progress" and row["assignee_id"] == admin["id"]
    await client.post(f"/admin/support/{first['conversation_id']}/messages", headers=other["headers"], json={"body": "Me too."})
    row = next(x for x in await queue(client, admin) if x["id"] == first["id"])
    assert row["assignee_id"] == admin["id"]  # still the first one
    other_row = next(x for x in await queue(client, admin) if x["id"] == second["id"])
    assert other_row["status"] == "open"  # another account's report is not touched
    await patch(client, admin, first["id"], status="resolved")
    await client.post(f"/admin/support/{first['conversation_id']}/messages", headers=admin["headers"], json={"body": "Anything else?"})
    assert next(x for x in await queue(client, admin) if x["id"] == first["id"])["status"] == "resolved"  # a reply does not reopen it
