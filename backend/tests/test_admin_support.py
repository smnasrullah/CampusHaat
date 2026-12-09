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


# ------------------------------------------------------------------ internal notes
NOTE = "Asked finance to check TrxID; reply within a day. INTERNAL-ONLY"


async def test_internal_notes_are_sealed_and_only_admins_read_them(client, totp_clock):
    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.models import AuditLog, SupportNote
    from tests.test_chat import messages
    from tests.test_notification_places import notices
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    conv = (await report(client, u, "I was charged twice for one order.", "payment")).json()["conversation_id"]
    r = await client.post(f"/admin/support/{conv}/notes", headers=admin["headers"], json={"body": NOTE})
    assert r.status_code == 201, r.text
    r = await client.get(f"/admin/support/{conv}/notes", headers=admin["headers"])
    assert r.status_code == 200, r.text
    assert [(n["body"], n["author_id"], n["author_name"]) for n in r.json()] == [(NOTE, admin["id"], "Admin")]
    async with SessionLocal() as db:
        stored = (await db.execute(select(SupportNote))).scalar_one()
        audits = (await db.execute(select(AuditLog.action, AuditLog.meta).where(AuditLog.action.like("admin.support_note%")))).all()
    assert b"INTERNAL-ONLY" not in stored.body_ct and stored.nonce
    assert sorted(a for a, _ in audits) == ["admin.support_note_add", "admin.support_notes_view"]
    assert "INTERNAL" not in str(audits)
    seen = (await messages(client, u, conv)).json()
    assert "INTERNAL-ONLY" not in str(seen) and "INTERNAL-ONLY" not in str(await notices(client, u))


async def test_notes_are_for_support_chats_and_admins_only(client, totp_clock):
    from tests.test_chat import open_chat
    admin = await h.make_admin(client, totp_clock)
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    dm = await open_chat(client, a, b)
    assert (await client.post(f"/admin/support/{dm}/notes", headers=admin["headers"], json={"body": NOTE})).status_code == 404
    assert (await client.get(f"/admin/support/{dm}/notes", headers=admin["headers"])).status_code == 404
    conv = (await report(client, a, "I was charged twice for one order.", "payment")).json()["conversation_id"]
    assert (await client.get(f"/admin/support/{conv}/notes", headers=a["headers"])).status_code == 403
    assert (await client.post(f"/admin/support/{conv}/notes", headers=admin["headers"], json={"body": ""})).status_code == 422
    assert (await client.post(f"/admin/support/{conv}/notes", headers=admin["headers"], json={"body": "x" * 2001})).status_code == 422


async def test_a_note_cannot_pass_for_a_message():
    """The associated data differs: a note's ciphertext never opens as a message of the same id, and back."""
    import uuid

    import pytest

    from app.core import msgcrypto
    conv, nid, author = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    from app.services import chat_keys
    key = msgcrypto.new_dek()
    nonce, ct = msgcrypto.encrypt(key, b"hello", chat_keys.note_aad(conv, nid, author))
    with pytest.raises(msgcrypto.DecryptError):
        msgcrypto.decrypt(key, nonce, ct, msgcrypto.message_aad(conv, nid, author))


# ------------------------------------------------------------------ photo replies
async def test_an_admin_replies_with_a_photo_the_account_can_open(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    conv = (await report(client, u, "The checkout page froze on my phone.", "bug")).json()["conversation_id"]
    r = await client.post(f"/admin/support/{conv}/attachments", headers=admin["headers"], files={"file": ("shot.png", h.png(), "image/png")}, data={"body": "This screen?"})
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["from_admin"] is True and m["attachment_count"] == 1 and m["body"] == "This screen?"
    got = await client.get(f"/conversations/{conv}/messages/{m['id']}/attachments/0", headers=u["headers"])
    assert got.status_code == 200 and got.headers["cache-control"] == "private, no-store"
    notes = (await client.get("/notifications", headers=u["headers"], params={"unread": True})).json()
    assert "message" in [n["type"] for n in notes]
    rows = await queue(client, admin, status="in_progress")
    assert [x["conversation_id"] for x in rows] == [conv]  # the reply started the work


async def test_admin_photo_replies_are_checked_like_any_photo(client, totp_clock):
    from tests.test_chat import open_chat
    admin = await h.make_admin(client, totp_clock)
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    conv = (await report(client, a, "The checkout page froze on my phone.", "bug")).json()["conversation_id"]
    bad = await client.post(f"/admin/support/{conv}/attachments", headers=admin["headers"], files={"file": ("x.png", b"%PDF-1.4 not an image", "image/png")})
    assert bad.status_code == 400
    dm = await open_chat(client, a, b)
    r = await client.post(f"/admin/support/{dm}/attachments", headers=admin["headers"], files={"file": ("x.png", h.png(), "image/png")})
    assert r.status_code == 404
    r = await client.post(f"/admin/support/{conv}/attachments", headers=a["headers"], files={"file": ("x.png", h.png(), "image/png")})
    assert r.status_code == 403
