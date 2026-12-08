"""Chat over HTTP: membership, pagination, unread counts, attachments, rate limit, blocking, reports, auto-created
order and contract chats, final system messages. (Live delivery: test_realtime.py.)"""
import io
from pathlib import Path

import pytest
from PIL import Image
from sqlalchemy import select, text

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.models import AuditLog, Message, Notification
from tests import helpers as h
from tests.test_order_flow import place, world


async def pair(client, clock):
    return await h.register(client, clock), await h.register(client, clock)


async def open_chat(client, a, b, *, accept: bool = True, **extra) -> str:
    """a starts a chat with b; strangers' direct chats are message requests, which b accepts unless accept=False."""
    r = await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"], **extra})
    assert r.status_code == 201, r.text
    conv = r.json()
    if accept and conv["request_state"] == "pending":
        assert (await client.post(f"/conversations/{conv['id']}/request/accept", headers=b["headers"])).status_code == 204
    return conv["id"]


async def say(client, user, conv, body="hello"):
    return await client.post(f"/conversations/{conv}/messages", headers=user["headers"], json={"body": body})


async def messages(client, user, conv, **params):
    return await client.get(f"/conversations/{conv}/messages", headers=user["headers"], params=params)


async def conversation(client, user, conv) -> dict:
    rows = (await client.get("/conversations", headers=user["headers"])).json()
    return next(c for c in rows if c["id"] == conv)


def code(r) -> str:
    return r.json()["detail"]["code"]


# --------------------------------------------------------------- membership
async def test_every_conversation_route_is_members_only(client, totp_clock):
    a, b = await pair(client, totp_clock)
    outsider = await h.register(client, totp_clock)
    conv = await open_chat(client, a, b)
    sent = await client.post(f"/conversations/{conv}/attachments", headers=a["headers"], files={"file": ("x.png", h.png(), "image/png")})
    assert sent.status_code == 201, sent.text
    mid = sent.json()["id"]
    o = outsider["headers"]
    for r in (
        await client.get(f"/conversations/{conv}/messages", headers=o),
        await client.post(f"/conversations/{conv}/messages", headers=o, json={"body": "let me in"}),
        await client.post(f"/conversations/{conv}/attachments", headers=o, files={"file": ("x.png", h.png(), "image/png")}),
        await client.get(f"/conversations/{conv}/messages/{mid}/attachments/0", headers=o),
        await client.post(f"/conversations/{conv}/read", headers=o),
    ):
        assert r.status_code == 403 and code(r) == "not_a_member", (r.request.url, r.text)
    assert (await client.get(f"/conversations/{conv}/messages/{mid}/attachments/0")).status_code == 401
    assert (await client.get("/conversations", headers=o)).json() == []
    # a message id from a conversation I am in does not open one in another conversation
    mine = await open_chat(client, outsider, a)
    assert (await client.get(f"/conversations/{mine}/messages/{mid}/attachments/0", headers=o)).status_code == 404
    assert (await messages(client, outsider, mine, before=mid)).status_code == 404


async def test_users_cannot_create_system_kinds_or_mislabel_context(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    seller, buyer = await pair(client, totp_clock)
    stranger = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, seller)
    listing = await h.make_listing(client, seller, await h.first_institution_id())

    start = lambda who, **body: client.post("/conversations", headers=who["headers"], json=body)  # noqa: E731
    for kind in ("order", "contract"):
        r = await start(buyer, other_user_id=seller["id"], kind=kind, context_id=listing["id"])
        assert r.status_code == 400 and code(r) == "invalid_conversation"
    assert (await start(buyer, other_user_id=seller["id"], kind="direct", context_id=listing["id"])).status_code == 400
    assert (await start(buyer, other_user_id=seller["id"], kind="listing")).status_code == 400
    # a listing chat must include its seller
    assert (await start(buyer, other_user_id=stranger["id"], kind="listing", context_id=listing["id"])).status_code == 400
    assert (await start(buyer, other_user_id=buyer["id"])).status_code == 400
    r = await start(buyer, other_user_id=seller["id"], kind="listing", context_id=listing["id"])
    assert r.status_code == 201
    c = await conversation(client, buyer, r.json()["id"])
    assert c["context_label"] == listing["title"] and c["participants"][0]["id"] == seller["id"]
    # private posting: invisible people cannot attach a chat to it
    await h.verify_user(client, totp_clock, admin, stranger)
    posting = (
        await client.post(
            "/postings", headers=seller["headers"],
            json={"post_type": "task", "visibility": "private", "title": "Private request", "description": "Only for the invited person here.", "invites": [{"email": buyer["email"]}]},
        )
    ).json()
    r = await start(stranger, other_user_id=seller["id"], kind="posting", context_id=posting["id"])
    assert r.status_code == 404 and code(r) == "posting_not_found"
    assert (await start(buyer, other_user_id=seller["id"], kind="posting", context_id=posting["id"])).status_code == 201


# ---------------------------------------------------- pagination and unread
async def test_history_pages_backwards_without_gaps_or_repeats(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    for i in range(7):
        assert (await say(client, a, conv, f"m{i}")).status_code == 201
    first = (await messages(client, b, conv, limit=3)).json()
    assert [m["body"] for m in first] == ["m4", "m5", "m6"]
    second = (await messages(client, b, conv, limit=3, before=first[0]["id"])).json()
    assert [m["body"] for m in second] == ["m1", "m2", "m3"]
    third = (await messages(client, b, conv, limit=3, before=second[0]["id"])).json()
    assert [m["body"] for m in third] == ["m0"]
    assert (await messages(client, b, conv, before="00000000-0000-0000-0000-000000000000")).status_code == 404
    assert (await messages(client, b, conv, limit=500)).status_code == 422


async def test_unread_counts_and_one_notification_per_conversation(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    for _ in range(3):
        await say(client, a, conv)
    assert (await client.get("/conversations/unread", headers=b["headers"])).json() == {"messages": 3, "conversations": 1, "requests": 0}
    assert (await client.get("/conversations/unread", headers=a["headers"])).json()["messages"] == 0  # never my own
    row = await conversation(client, b, conv)
    assert row["unread"] == 3 and row["last_message"]["body"] == "hello" and row["can_send"] is True
    notes = (await client.get("/notifications", headers=b["headers"], params={"unread": True})).json()
    assert [n["type"] for n in notes] == ["message"]

    older = (await messages(client, b, conv, before=row["last_message"]["id"])).json()
    assert older and (await conversation(client, b, conv))["unread"] == 3  # paging back does not mark read
    assert (await client.post(f"/conversations/{conv}/read", headers=b["headers"])).status_code == 204
    assert (await conversation(client, b, conv))["unread"] == 0
    assert (await client.get("/notifications", headers=b["headers"], params={"unread": True})).json() == []
    await say(client, a, conv)
    assert (await conversation(client, b, conv))["unread"] == 1
    await messages(client, b, conv)  # opening the newest page marks read
    assert (await conversation(client, b, conv))["unread"] == 0


async def test_empty_text_is_refused(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    r = await say(client, a, conv, "   ")
    assert r.status_code == 400 and code(r) == "empty_message"


# ------------------------------------------------------------- attachments
async def test_attachment_is_reencoded_private_and_member_only(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    photo = h.png(1800, 900, exif=True)
    assert b"SecretCameraMaker" in photo
    r = await client.post(f"/conversations/{conv}/attachments", headers=a["headers"], files={"file": ("../../evil.jpg", photo, "image/jpeg")}, data={"body": "the book"})
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["attachment_count"] == 1 and m["body"] == "the book" and "attachments" not in m  # storage keys stay private

    got = await client.get(f"/conversations/{conv}/messages/{m['id']}/attachments/0", headers=b["headers"])
    assert got.status_code == 200 and got.headers["content-type"] == "image/webp" and got.headers["cache-control"] == "private, no-store"
    assert b"SecretCameraMaker" not in got.content and Image.open(io.BytesIO(got.content)).size == (1600, 800)
    thumb = await client.get(f"/conversations/{conv}/messages/{m['id']}/attachments/0", headers=b["headers"], params={"thumb": True})
    assert Image.open(io.BytesIO(thumb.content)).width == 480
    assert (await client.get(f"/conversations/{conv}/messages/{m['id']}/attachments/1", headers=b["headers"])).status_code == 404

    root = Path(get_settings().storage_dir)
    stored = list((root / "private" / "chat" / conv.replace("-", "")).glob("*"))
    assert len(stored) == 2 and all(p.suffix == ".enc" and "evil" not in p.name for p in stored)
    for p in stored:  # encrypted at rest: not an image on disk
        with pytest.raises(Exception):  # noqa: B017, PT011 - any decoder error
            Image.open(io.BytesIO(p.read_bytes()))
    name = stored[0].name
    for url in (f"/media/chat/{stored[0].parent.name}/{name}", f"/media/listings/{stored[0].parent.name}/{name}"):
        assert (await client.get(url)).status_code in (404, 422)  # the public route cannot reach them

    bad = await client.post(f"/conversations/{conv}/attachments", headers=a["headers"], files={"file": ("x.png", b"%PDF-1.4 not an image", "image/png")})
    assert bad.status_code == 400 and code(bad) == "invalid_image"


# -------------------------------------------------------------- rate limit
async def test_message_rate_limit_is_per_user_and_covers_attachments(client, totp_clock, settings, kv_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    settings(rate_limit_enabled=True, chat_messages_per_minute=3)
    for _ in range(2):
        assert (await say(client, a, conv)).status_code == 201
    upload = lambda: client.post(f"/conversations/{conv}/attachments", headers=a["headers"], files={"file": ("x.png", h.png(), "image/png")})  # noqa: E731
    assert (await upload()).status_code == 201
    r = await say(client, a, conv)
    assert r.status_code == 429 and code(r) == "rate_limited" and int(r.headers["retry-after"]) >= 1
    assert (await upload()).status_code == 429
    r = await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"], "first_message": "sneaky"})
    assert r.status_code == 429  # the first-message shortcut is limited too
    assert (await say(client, b, conv)).status_code == 201  # b has their own allowance
    kv_clock["t"] += 61
    assert (await say(client, a, conv)).status_code == 201


# ---------------------------------------------------------------- blocking
async def test_block_stops_both_directions_until_unblocked(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    await say(client, a, conv)
    assert (await client.post("/blocks", headers=b["headers"], json={"user_id": b["id"]})).status_code == 400
    assert (await client.post("/blocks", headers=b["headers"], json={"user_id": a["id"]})).status_code == 204
    assert (await client.post("/blocks", headers=b["headers"], json={"user_id": a["id"]})).status_code == 204  # idempotent
    for who in (a, b):
        r = await say(client, who, conv)
        assert r.status_code == 403 and code(r) == "chat_blocked"
    r = await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"]})
    assert r.status_code == 403 and code(r) == "chat_blocked"
    assert (await conversation(client, a, conv))["can_send"] is False
    assert (await conversation(client, a, conv))["participants"][0]["blocked_by_me"] is False  # a is not told who blocked
    assert (await conversation(client, b, conv))["participants"][0]["blocked_by_me"] is True
    assert (await messages(client, a, conv)).status_code == 200  # history stays readable
    assert (await client.get("/blocks", headers=b["headers"])).json()[0]["user_id"] == a["id"]
    # a "delete" by the blocked person only touches their own (non-existent) block
    assert (await client.delete(f"/blocks/{b['id']}", headers=a["headers"])).status_code == 204
    assert (await say(client, a, conv)).status_code == 403
    assert (await client.delete(f"/blocks/{a['id']}", headers=b["headers"])).status_code == 204
    assert (await say(client, a, conv)).status_code == 201


# ------------------------------------------------------ order and contract
async def assigned_order(client, clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, clock)
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    conv = next(c for c in (await client.get("/conversations", headers=buyer["headers"])).json() if c["context_id"] == oid)
    assert (await say(client, buyer, conv["id"], "my flat code is 4B, only for you")).status_code == 201
    await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    offer = (await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json={"fee": "50", "eta_minutes": 60})).json()
    await client.post(f"/orders/{oid}/offers/{offer['id']}/select", headers=buyer["headers"])
    assert (await messages(client, courier, conv["id"])).status_code == 403  # chosen, not yet paid for
    r = await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(buyer["headers"]), json={"method": "bkash", "sender_number": "01712345678", "trx_id": "CHATTRX001"})
    assert r.status_code == 201, r.text
    assert (await messages(client, courier, conv["id"])).status_code == 403
    pid = (await client.get("/admin/payments", headers=admin["headers"])).json()[0]["id"]
    assert (await client.post(f"/admin/payments/{pid}/verify", headers=h.ik(admin["headers"]))).status_code == 200
    return admin, seller, buyer, courier, oid, conv["id"]


async def test_courier_joins_order_chat_on_assignment_and_sees_nothing_older(client, totp_clock):
    admin, seller, buyer, courier, oid, conv = await assigned_order(client, totp_clock)
    before_reading = await conversation(client, courier, conv)
    assert before_reading["unread"] == 1 and before_reading["last_message"]["system_code"] == "order.courier_assigned"
    seen = (await messages(client, courier, conv)).json()
    assert [m["system_code"] for m in seen] == ["order.courier_assigned"]
    all_of_it = (await messages(client, buyer, conv)).json()
    assert [m["system_code"] for m in all_of_it][:2] == ["order.placed", None]
    assert all_of_it[0]["system_params"]["order_no"].startswith("CH-")
    private = next(m for m in all_of_it if not m["is_system"])
    r = await messages(client, courier, conv, before=private["id"])
    assert r.status_code == 404
    row = await conversation(client, courier, conv)
    assert row["unread"] == 0 and row["context_label"].startswith("CH-") and len(row["participants"]) == 2
    assert (await say(client, courier, conv, "on my way")).status_code == 201
    # one order chat, no matter how many transitions
    mine = (await client.get("/conversations", headers=buyer["headers"])).json()
    assert [c["context_id"] for c in mine] == [oid]


async def test_blocking_cannot_strand_a_running_order_but_applies_afterwards(client, totp_clock):
    admin, seller, buyer, courier, oid, conv = await assigned_order(client, totp_clock)
    await client.post("/blocks", headers=buyer["headers"], json={"user_id": courier["id"]})
    assert (await say(client, courier, conv, "I am at the gate")).status_code == 201
    assert (await conversation(client, courier, conv))["can_send"] is True
    assert (await client.post("/conversations", headers=courier["headers"], json={"other_user_id": buyer["id"]})).status_code == 403
    for step in ("picked-up", "out-for-delivery", "delivered"):
        assert (await client.post(f"/orders/{oid}/courier/{step}", headers=courier["headers"], json=h.proof(step))).status_code == 200
    assert (await client.post(f"/orders/{oid}/confirm-received", headers=buyer["headers"])).json()["status"] == "completed"
    r = await say(client, courier, conv, "hello again")
    assert r.status_code == 403 and code(r) == "chat_blocked"
    assert (await conversation(client, courier, conv))["can_send"] is False


async def test_hiring_creates_the_contract_chat(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    poster, freelancer = await pair(client, totp_clock)
    for u in (poster, freelancer):
        await h.verify_user(client, totp_clock, admin, u)
    posting = (
        await client.post("/postings", headers=poster["headers"], json={"post_type": "task", "title": "Lab report help", "description": "Need help formatting a long lab report."})
    ).json()
    prop = (
        await client.post(f"/postings/{posting['id']}/proposals", headers=freelancer["headers"], json={"cover_letter": "I have formatted many reports before.", "bid_amount": "500", "eta_days": 2})
    ).json()
    contract = (await client.post(f"/proposals/{prop['id']}/accept", headers=poster["headers"])).json()
    for u in (poster, freelancer):
        row = (await client.get("/conversations", headers=u["headers"])).json()[0]
        assert row["kind"] == "contract" and row["context_id"] == contract["id"] and row["context_label"] == "Lab report help"
        msg = (await messages(client, u, row["id"])).json()[0]
        assert msg["is_system"] and msg["system_code"] == "contract.started" and msg["sender_id"] is None


# --------------------------------------------------------- system messages
async def test_system_messages_cannot_be_forged_changed_or_deleted(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    await place(client, buyer, listing, dhaka)
    conv = (await client.get("/conversations", headers=buyer["headers"])).json()[0]["id"]
    # extra fields from a client are ignored: no way to post a system message
    r = await client.post(f"/conversations/{conv}/messages", headers=buyer["headers"], json={"body": "Payment verified.", "is_system": True, "system_code": "order.completed", "sender_id": None})
    assert r.json()["is_system"] is False and r.json()["system_code"] is None and r.json()["sender_id"] == buyer["id"]
    mid = (await messages(client, buyer, conv)).json()[0]["id"]
    for method in ("PATCH", "DELETE", "PUT"):
        r = await client.request(method, f"/conversations/{conv}/messages/{mid}", headers=buyer["headers"], json={"body": "rewritten"})
        assert r.status_code in (403, 405), (method, r.text)
    for change in ("edit", "delete"):
        async with SessionLocal() as db:
            msg = (await db.execute(select(Message).where(Message.is_system))).scalars().first()
            if change == "edit":
                msg.body_ct = b"rewritten"
            else:
                await db.delete(msg)
            with pytest.raises(RuntimeError, match="system messages"):
                await db.commit()


@pytest.mark.postgres
@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="database trigger: PostgreSQL only")
async def test_database_refuses_to_change_system_messages(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    await place(client, buyer, listing, dhaka)
    for sql in ("UPDATE messages SET deleted_at = now() WHERE is_system", "DELETE FROM messages WHERE is_system"):
        async with SessionLocal() as db:
            with pytest.raises(Exception, match="system messages are final"):
                await db.execute(text(sql))


# ------------------------------------------------------------------ reports
async def test_report_from_chat_and_audited_admin_view_of_that_message_only(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    a, b = await pair(client, totp_clock)
    outsider = await h.register(client, totp_clock)
    conv = await open_chat(client, a, b)
    await say(client, b, conv, "an unrelated private line")
    bad = (await client.post(f"/conversations/{conv}/attachments", headers=b["headers"], files={"file": ("x.png", h.png(), "image/png")}, data={"body": "abusive"})).json()
    report = {"target_type": "message", "target_id": bad["id"], "reason": "abuse"}
    r = await client.post("/reports", headers=outsider["headers"], json=report)
    assert r.status_code == 403 and code(r) == "not_a_member"
    r = await client.post("/reports", headers=a["headers"], json=report)
    assert r.status_code == 201
    rid = r.json()["id"]
    why = {"reason": "abuse report check"}
    url = f"/admin/reports/{rid}/messages"
    assert (await client.get(url, headers=a["headers"], params=why)).status_code == 403
    assert (await client.get(f"{url}/{bad['id']}/attachments/0", headers=a["headers"], params=why)).status_code == 403
    assert (await client.get(url, headers=admin["headers"])).status_code == 422  # a reason is required
    (seen,) = (await client.get(url, headers=admin["headers"], params=why)).json()
    assert seen["body"] == "abusive" and seen["sender_id"] == b["id"] and seen["sender_name"].startswith("Test User")
    pic = await client.get(f"{url}/{bad['id']}/attachments/0", headers=admin["headers"], params=why)
    assert pic.status_code == 200 and pic.headers["cache-control"] == "no-store"
    assert Image.open(io.BytesIO(pic.content)).format == "WEBP"
    # the admin still cannot read the conversation itself
    assert (await client.get(f"/conversations/{conv}/messages", headers=admin["headers"])).status_code == 403
    # a report about a user does not open any message
    u = (await client.post("/reports", headers=a["headers"], json={"target_type": "user", "target_id": b["id"], "reason": "spam"})).json()
    assert (await client.get(f"/admin/reports/{u['id']}/messages", headers=admin["headers"], params=why)).status_code == 404
    async with SessionLocal() as db:
        rows = (await db.execute(select(AuditLog).where(AuditLog.action.like("admin.reported_%")))).scalars().all()
        assert {r.action for r in rows} == {"admin.reported_message_decrypt", "admin.reported_attachment_decrypt"}
        assert all(r.meta["reason"] == "abuse report check" for r in rows)
        assert (await db.execute(select(Notification).where(Notification.type == "message"))).scalars().first() is not None
