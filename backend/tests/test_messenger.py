"""Messenger (Phase 19-2): message requests, people search, support chats, encryption at rest, ordering and retries,
replies, edit / delete, receipts, mute, privacy settings, read-only chats, spam rules, multi-message reports with
audited decryption, retention, master-key rotation, and IDOR on every {id} route. (Older chat rules: test_chat.py.)"""
import uuid
from datetime import timedelta

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select, text, update

from app.core import msgcrypto
from app.core.config import get_settings
from app.core.db import SessionLocal
from app.models import AuditLog, Conversation, ConversationKey, Message, MessageRevision
from app.models.base import utcnow
from app.services import chat, chat_keys
from tests import helpers as h
from tests.test_chat import code, conversation, messages, open_chat, pair, say
from tests.test_order_flow import place, world


async def rows(client, user, **params) -> list[dict]:
    return (await client.get("/conversations", headers=user["headers"], params=params)).json()


# ---------------------------------------------------------------- requests
async def test_stranger_direct_chat_is_a_request_until_accepted(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b, accept=False)
    assert (await conversation(client, a, conv))["request_state"] == "pending"
    # b sees it under requests, not chats
    assert [c["id"] for c in await rows(client, b, box="requests")] == [conv]
    assert conv not in [c["id"] for c in await rows(client, b)]
    for i in range(3):
        assert (await say(client, a, conv, f"hi {i}")).status_code == 201
    r = await say(client, a, conv, "one more")
    assert r.status_code == 403 and code(r) == "request_pending"
    att = await client.post(f"/conversations/{conv}/attachments", headers=a["headers"], files={"file": ("x.png", h.png(), "image/png")})
    assert att.status_code == 403 and code(att) == "request_pending"
    assert (await client.get("/conversations/unread", headers=b["headers"])).json() == {"messages": 0, "conversations": 0, "requests": 1}
    notes = (await client.get("/notifications", headers=b["headers"], params={"unread": True})).json()
    assert [n["type"] for n in notes] == ["message_request"]
    # only the recipient decides
    assert (await client.post(f"/conversations/{conv}/request/accept", headers=a["headers"])).status_code == 400
    assert (await client.post(f"/conversations/{conv}/request/accept", headers=b["headers"])).status_code == 204
    assert (await conversation(client, b, conv))["request_state"] == "accepted"
    assert (await say(client, a, conv, "thanks")).status_code == 201


async def test_links_wait_for_acceptance_and_a_reply_accepts(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b, accept=False)
    r = await say(client, a, conv, "cheap books at bit.ly/xyz")
    assert r.status_code == 400 and code(r) == "links_after_accept"
    assert (await say(client, b, conv, "who is this?")).status_code == 201  # answering accepts
    assert (await conversation(client, a, conv))["request_state"] == "accepted"
    assert (await say(client, a, conv, "see https://example.com/book")).status_code == 201


async def test_decline_is_not_shown_to_the_requester_and_cools_down(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b, accept=False)
    await say(client, a, conv, "hello there")
    assert (await client.post(f"/conversations/{conv}/request/decline", headers=b["headers"])).status_code == 204
    assert await rows(client, b, box="requests") == [] and conv not in [c["id"] for c in await rows(client, b)]
    seen_by_a = await conversation(client, a, conv)
    assert seen_by_a["request_state"] == "pending"  # never "declined"
    r = await say(client, a, conv, "again?")
    assert r.status_code == 403 and code(r) == "request_pending"
    # starting again finds the same chat, still closed
    again = await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"]})
    assert again.json()["id"] == conv
    async with SessionLocal() as db:
        await db.execute(update(Conversation).where(Conversation.id == uuid.UUID(conv)).values(request_decided_at=utcnow() - timedelta(days=31)))
        await db.commit()
    assert (await say(client, a, conv, "after a month")).status_code == 201
    assert [c["id"] for c in await rows(client, b, box="requests")] == [conv]


async def test_block_from_a_request_declines_it(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b, accept=False)
    await say(client, a, conv, "hello")
    assert (await client.post("/blocks", headers=b["headers"], json={"user_id": a["id"]})).status_code == 204
    assert await rows(client, b, box="requests") == []
    assert code(await say(client, a, conv, "hello?")) in ("chat_blocked", "request_pending")


async def test_known_people_skip_the_request_and_request_limit(client, totp_clock, settings):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    await place(client, buyer, listing, dhaka)  # the order chat makes them known to each other
    r = await client.post("/conversations", headers=buyer["headers"], json={"other_user_id": seller["id"]})
    assert r.json()["request_state"] == "none"
    # listing chats are never requests: the seller invited contact
    stranger = await h.register(client, totp_clock)
    r = await client.post("/conversations", headers=stranger["headers"], json={"other_user_id": seller["id"], "kind": "listing", "context_id": listing["id"]})
    assert r.json()["request_state"] == "none"
    settings(rate_limit_enabled=True, chat_requests_per_day=1)
    others = [await h.register(client, totp_clock) for _ in range(2)]
    assert (await client.post("/conversations", headers=stranger["headers"], json={"other_user_id": others[0]["id"]})).status_code == 201
    r = await client.post("/conversations", headers=stranger["headers"], json={"other_user_id": others[1]["id"]})
    assert r.status_code == 429


# ------------------------------------------------------- who may talk to whom
async def test_couriers_only_inside_a_running_order_and_admins_only_via_support(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    r = await client.post("/conversations", headers=buyer["headers"], json={"other_user_id": courier["id"]})
    assert r.status_code == 404 and code(r) == "user_not_found"  # looks like nobody
    r = await client.post("/conversations", headers=courier["headers"], json={"other_user_id": buyer["id"]})
    assert r.status_code == 404
    r = await client.post("/conversations", headers=buyer["headers"], json={"other_user_id": admin["id"]})
    assert r.status_code == 400 and code(r) == "use_support"
    # an admin may start a chat with anyone, couriers included, and it is no request
    r = await client.post("/conversations", headers=admin["headers"], json={"other_user_id": courier["id"], "first_message": "Please update your documents."})
    assert r.status_code == 201 and r.json()["request_state"] == "none"
    row = await conversation(client, courier, r.json()["id"])
    assert row["title"] == chat.ADMIN_NAME and row["participants"][0]["account_type"] == "admin"
    assert (await say(client, courier, r.json()["id"], "done")).status_code == 201


async def test_people_search_shows_names_only_and_hides_couriers_and_admins(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    shop = await h.make_shop(client, totp_clock, admin)
    search = lambda who, **p: client.get("/people", headers=who["headers"], params=p)  # noqa: E731
    found = (await search(buyer, q="Test")).json()
    kinds = {p["account_type"] for p in found}
    assert "delivery" not in kinds and "admin" not in kinds and buyer["id"] not in {p["id"] for p in found}
    assert seller["id"] in {p["id"] for p in found}
    for p in found:
        assert set(p) == {"id", "name", "account_type", "institution"} and "@" not in p["name"]
    assert (await search(buyer, q="Test", type="delivery")).json() == []
    admin_view = (await search(admin, q="Test", type="delivery")).json()
    assert courier["id"] in {p["id"] for p in admin_view}
    shops = (await search(buyer, q="Nilkhet", type="shop")).json()
    assert [(p["id"], p["name"]) for p in shops] == [(shop["id"], "Nilkhet Book Corner")]  # the shop's name, not the owner's
    # never by email or phone
    assert (await search(buyer, q=seller["email"])).json() == []
    assert (await search(buyer, q="x")).status_code == 422
    await client.post("/blocks", headers=seller["headers"], json={"user_id": buyer["id"]})
    assert seller["id"] not in {p["id"] for p in (await search(buyer, q="Test")).json()}


async def test_support_chat_reaches_admins_who_answer_as_the_team(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    other = await h.register(client, totp_clock)
    conv = (await client.post("/support/conversation", headers=u["headers"])).json()
    assert conv["kind"] == "support" and conv["title"] == chat.ADMIN_NAME and conv["participants"] == []
    assert (await client.post("/support/conversation", headers=u["headers"])).json()["id"] == conv["id"]  # one per account
    assert (await say(client, u, conv["id"], "I was charged twice")).status_code == 201
    assert (await client.post("/support/conversation", headers=admin["headers"])).status_code == 400
    inbox = (await client.get("/admin/support", headers=admin["headers"])).json()
    assert [(i["id"], i["account_id"], i["waiting"]) for i in inbox] == [(conv["id"], u["id"], True)]
    assert (await client.get("/admin/support", headers=u["headers"])).status_code == 403
    seen = (await client.get(f"/admin/support/{conv['id']}/messages", headers=admin["headers"])).json()
    assert [m["body"] for m in seen] == ["I was charged twice"]
    r = await client.post(f"/admin/support/{conv['id']}/messages", headers=admin["headers"], json={"body": "We are checking it."})
    assert r.status_code == 201 and r.json()["sender_id"] == admin["id"] and r.json()["from_admin"]
    mine = (await messages(client, u, conv["id"])).json()
    assert mine[-1]["body"] == "We are checking it." and mine[-1]["from_admin"] and mine[-1]["sender_id"] is None  # admin stays anonymous
    assert (await client.get("/admin/support", headers=admin["headers"])).json()[0]["waiting"] is False
    # nobody else gets in
    assert (await messages(client, other, conv["id"])).status_code == 403
    assert (await client.get(f"/admin/support/{uuid.uuid4()}/messages", headers=admin["headers"])).status_code == 404
    direct = await open_chat(client, u, other)
    assert (await client.get(f"/admin/support/{direct}/messages", headers=admin["headers"])).status_code == 404  # not a support chat
    async with SessionLocal() as db:
        actions = set((await db.execute(select(AuditLog.action))).scalars())
    assert {"admin.support_view", "admin.support_reply"} <= actions


# ---------------------------------------------------------- encryption at rest
async def test_bodies_are_ciphertext_in_the_database(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    await say(client, a, conv, "my bkash pin is never this")
    async with SessionLocal() as db:
        msg = (await db.execute(select(Message).where(Message.conversation_id == uuid.UUID(conv)))).scalars().one()
        key = (await db.execute(select(ConversationKey).where(ConversationKey.conversation_id == uuid.UUID(conv)))).scalar_one()
        assert b"bkash" not in msg.body_ct and msg.cipher == msgcrypto.CIPHER and len(msg.nonce) == 12
        assert key.kek_id == msgcrypto.wrapper().kek_id and "bkash" not in key.wrapped_dek
        dump = " ".join(str(v) for v in (await db.execute(text("SELECT * FROM messages"))).first())
        assert "bkash" not in dump
        # moving the ciphertext to another chat fails instead of showing it there
        other = await open_chat(client, a, await h.register(client, totp_clock))
        await say(client, a, other, "decoy")
        target = (await db.execute(select(Message).where(Message.conversation_id == uuid.UUID(other)))).scalars().one()
        target.body_ct, target.nonce = msg.body_ct, msg.nonce
        await db.commit()
        chat_keys.forget()
        with pytest.raises(msgcrypto.DecryptError):
            await chat_keys.open_text(db, target)


# ------------------------------------------------------ order, retries, replies
async def test_seq_is_monotonic_and_client_msg_id_makes_retries_safe(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    first = await client.post(f"/conversations/{conv}/messages", headers=a["headers"], json={"body": "once", "client_msg_id": "tab1-000001"})
    again = await client.post(f"/conversations/{conv}/messages", headers=a["headers"], json={"body": "once", "client_msg_id": "tab1-000001"})
    assert first.status_code == again.status_code == 201 and first.json()["id"] == again.json()["id"]
    second = (await say(client, b, conv, "twice")).json()
    assert [m["seq"] for m in (await messages(client, a, conv)).json()] == [1, 2] and second["seq"] == 2
    # the same retry key in another chat is a client bug, not a copy
    other = await open_chat(client, a, await h.register(client, totp_clock))
    r = await client.post(f"/conversations/{other}/messages", headers=a["headers"], json={"body": "x", "client_msg_id": "tab1-000001"})
    assert r.status_code == 409
    # catching up after a reconnect
    assert [m["body"] for m in (await messages(client, a, conv, after_seq=1)).json()] == ["twice"]
    assert [m["body"] for m in (await messages(client, a, conv, before_seq=2)).json()] == ["once"]


async def test_reply_quotes_only_messages_of_the_same_chat(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    q = (await say(client, a, conv, "Is the book still there?")).json()
    r = await client.post(f"/conversations/{conv}/messages", headers=b["headers"], json={"body": "Yes", "reply_to_id": q["id"]})
    assert r.status_code == 201 and r.json()["reply_to"]["body"] == "Is the book still there?" and r.json()["reply_to"]["sender_id"] == a["id"]
    other = await open_chat(client, a, await h.register(client, totp_clock))
    foreign = (await say(client, a, other, "elsewhere")).json()
    r = await client.post(f"/conversations/{conv}/messages", headers=b["headers"], json={"body": "x", "reply_to_id": foreign["id"]})
    assert r.status_code == 404  # b cannot even learn it exists


async def test_edit_keeps_the_old_text_for_reports_and_delete_shows_removed(client, totp_clock, settings):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    m = (await say(client, a, conv, "send 500 to 01711111111")).json()
    url = f"/conversations/{conv}/messages/{m['id']}"
    assert (await client.patch(url, headers=b["headers"], json={"body": "mine now"})).status_code == 403
    r = await client.patch(url, headers=a["headers"], json={"body": "never mind"})
    assert r.status_code == 200 and r.json()["body"] == "never mind" and r.json()["edited_at"]
    async with SessionLocal() as db:
        msg = (await db.execute(select(Message).where(Message.id == uuid.UUID(m["id"])))).scalar_one()
        assert await chat_keys.open_revisions(db, msg) == [(1, "send 500 to 01711111111")]
        await db.execute(update(Message).where(Message.id == msg.id).values(created_at=utcnow() - timedelta(minutes=16)))
        await db.commit()
    r = await client.patch(url, headers=a["headers"], json={"body": "too late"})
    assert r.status_code == 400 and code(r) == "edit_window_passed"
    assert (await client.delete(url, headers=b["headers"])).status_code == 403
    assert (await client.delete(url, headers=a["headers"])).status_code == 204
    seen = (await messages(client, b, conv)).json()[0]
    assert seen["deleted"] and seen["body"] == "" and seen["attachment_count"] == 0
    assert (await client.delete(url, headers=a["headers"])).status_code == 400


async def test_read_and_delivered_ticks_and_hidden_receipts_work_both_ways(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    m = (await say(client, a, conv, "ping")).json()
    row = await conversation(client, a, conv)
    assert (row["others_delivered_seq"], row["others_read_seq"]) == (0, 0)
    assert (await client.post(f"/conversations/{conv}/delivered", headers=b["headers"], json={"seq": m["seq"]})).status_code == 204
    assert (await conversation(client, a, conv))["others_delivered_seq"] == m["seq"]
    await client.post(f"/conversations/{conv}/read", headers=b["headers"], json={"seq": m["seq"]})
    assert (await conversation(client, a, conv))["others_read_seq"] == m["seq"]
    # b hides read receipts: a no longer sees them, and b sees nobody's
    assert (await client.put("/me/chat-settings", headers=b["headers"], json={"read_receipts": False, "show_online": True})).status_code == 200
    assert (await client.get("/me/chat-settings", headers=b["headers"])).json() == {"read_receipts": False, "show_online": True, "show_typing": True, "show_last_seen": True}
    assert (await conversation(client, a, conv))["others_read_seq"] is None
    await say(client, b, conv, "pong")
    await client.post(f"/conversations/{conv}/read", headers=a["headers"])
    assert (await conversation(client, b, conv))["others_read_seq"] is None


async def test_mute_stops_notifications_not_unread(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    assert (await client.put(f"/conversations/{conv}/mute", headers=b["headers"], json={"hours": 8})).status_code == 204
    assert (await conversation(client, b, conv))["muted_until"]
    await say(client, a, conv, "quiet")
    assert (await client.get("/notifications", headers=b["headers"], params={"unread": True})).json() == []
    assert (await conversation(client, b, conv))["unread"] == 1
    await client.put(f"/conversations/{conv}/mute", headers=b["headers"], json={})
    assert (await conversation(client, b, conv))["muted_until"] is None


async def test_chats_with_closed_or_blocked_accounts_are_read_only(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    await say(client, a, conv, "hi")
    assert (await client.post(f"/admin/users/{b['id']}/block", headers=admin["headers"], json={"reason": "fraud"})).status_code < 300
    r = await say(client, a, conv, "still there?")
    assert r.status_code == 403 and code(r) == "chat_read_only"
    row = await conversation(client, a, conv)
    assert row["can_send"] is False and (await messages(client, a, conv)).status_code == 200


async def test_length_links_and_repeated_text(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    assert (await say(client, a, conv, "x" * 2001)).status_code == 422
    r = await say(client, a, conv, "a.com b.com c.com d.com")
    assert r.status_code == 400 and code(r) == "too_many_links"
    spam = "Earn money fast, message me now for details"
    for _ in range(get_settings().chat_duplicate_per_10min):
        assert (await say(client, a, conv, spam)).status_code == 201
    r = await say(client, a, conv, spam)
    assert r.status_code == 429 and code(r) == "spam_suspected"
    assert (await say(client, a, conv, "ok")).status_code == 201  # short everyday replies are never "spam"
    assert (await say(client, a, conv, "ok")).status_code == 201


# ------------------------------------------------------------------ reports
async def test_report_covers_chosen_messages_only_with_revisions_and_audit(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    private = (await say(client, b, conv, "private, not reported")).json()
    m1 = (await say(client, b, conv, "pay me first")).json()
    m2 = (await say(client, b, conv, "or else")).json()
    await client.patch(f"/conversations/{conv}/messages/{m2['id']}", headers=b["headers"], json={"body": "just kidding"})
    await client.delete(f"/conversations/{conv}/messages/{m1['id']}", headers=b["headers"])
    other_conv = await open_chat(client, a, await h.register(client, totp_clock))
    elsewhere = (await say(client, a, other_conv, "elsewhere")).json()
    bad = {"target_type": "message", "target_id": m1["id"], "reason": "scam", "message_ids": [m2["id"], elsewhere["id"]]}
    assert (await client.post("/reports", headers=a["headers"], json=bad)).status_code == 404  # all from one chat
    assert (await client.post("/reports", headers=a["headers"], json={"target_type": "user", "target_id": b["id"], "reason": "scam", "message_ids": [m1["id"]]})).status_code == 400
    r = await client.post("/reports", headers=a["headers"], json={**bad, "message_ids": [m2["id"]]})
    assert r.status_code == 201
    got = (await client.get(f"/admin/reports/{r.json()['id']}/messages", headers=admin["headers"], params={"reason": "scam report"})).json()
    assert [g["id"] for g in got] == [m1["id"], m2["id"]] and private["id"] not in {g["id"] for g in got}
    assert got[0]["body"] == "pay me first" and got[0]["deleted"]  # removal does not hide reported evidence
    assert got[1]["body"] == "just kidding" and got[1]["revisions"] == [{"revision": 1, "body": "or else"}]
    async with SessionLocal() as db:
        audits = (await db.execute(select(AuditLog).where(AuditLog.action == "admin.reported_message_decrypt"))).scalars().all()
    assert {x.target_id.replace("-", "") for x in audits} == {m1["id"].replace("-", ""), m2["id"].replace("-", "")}
    assert len(audits) == 2 and all(x.meta["reason"] == "scam report" for x in audits)


# ---------------------------------------------------------------- retention
async def test_deleted_messages_are_purged_after_retention_unless_reported(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    gone = (await say(client, a, conv, "delete me")).json()
    held = (await say(client, a, conv, "reported then deleted")).json()
    await client.patch(f"/conversations/{conv}/messages/{gone['id']}", headers=a["headers"], json={"body": "delete me now"})
    assert (await client.post("/reports", headers=b["headers"], json={"target_type": "message", "target_id": held["id"], "reason": "abuse"})).status_code == 201
    for m in (gone, held):
        await client.delete(f"/conversations/{conv}/messages/{m['id']}", headers=a["headers"])
    async with SessionLocal() as db:
        await db.execute(update(Message).where(Message.conversation_id == uuid.UUID(conv)).values(deleted_at=utcnow() - timedelta(days=31)))
        await db.commit()
        assert await chat.purge_deleted(db) == 1
        g = (await db.execute(select(Message).where(Message.id == uuid.UUID(gone["id"])))).scalar_one()
        k = (await db.execute(select(Message).where(Message.id == uuid.UUID(held["id"])))).scalar_one()
        assert g.body_ct is None and g.purged_at is not None and k.body_ct is not None
        assert (await db.execute(select(MessageRevision).where(MessageRevision.message_id == g.id))).first() is None
        assert await chat.purge_deleted(db) == 0  # idempotent


# ------------------------------------------------------------- key rotation
async def test_master_key_rotation_rewraps_without_touching_messages(client, totp_clock, settings):
    from app.scripts import rotate_message_keys

    old, new = Fernet.generate_key().decode(), Fernet.generate_key().decode()
    settings(message_master_keys=old)
    chat_keys.forget()
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    await say(client, a, conv, "written under the old key")
    async with SessionLocal() as db:
        before = (await db.execute(select(Message.body_ct))).scalars().all()
    settings(message_master_keys=f"{new},{old}")
    assert (await rotate_message_keys.run(dry_run=True))["would_rewrap"] >= 1
    report = await rotate_message_keys.run()
    assert report["unreadable_after"] == 0 and (await rotate_message_keys.run())["rewrapped"] == 0  # re-run: nothing left
    settings(message_master_keys=new)  # the old key is retired
    chat_keys.forget()
    assert [m["body"] for m in (await messages(client, b, conv)).json()] == ["written under the old key"]
    async with SessionLocal() as db:
        assert (await db.execute(select(Message.body_ct))).scalars().all() == before  # messages untouched


# --------------------------------------------------------------------- IDOR
async def test_every_new_id_route_is_members_only(client, totp_clock):
    a, b = await pair(client, totp_clock)
    outsider = await h.register(client, totp_clock)
    conv = await open_chat(client, a, b)
    m = (await say(client, a, conv, "mine")).json()
    o = outsider["headers"]
    for r in (
        await client.get(f"/conversations/{conv}", headers=o),
        await client.patch(f"/conversations/{conv}/messages/{m['id']}", headers=o, json={"body": "x"}),
        await client.delete(f"/conversations/{conv}/messages/{m['id']}", headers=o),
        await client.post(f"/conversations/{conv}/delivered", headers=o, json={"seq": 1}),
        await client.post(f"/conversations/{conv}/read", headers=o, json={"seq": 1}),
        await client.put(f"/conversations/{conv}/mute", headers=o, json={"hours": 1}),
        await client.post(f"/conversations/{conv}/request/accept", headers=o),
        await client.post(f"/conversations/{conv}/request/decline", headers=o),
        await client.get(f"/conversations/{conv}/messages", headers=o, params={"after_seq": 0}),
    ):
        assert r.status_code == 403 and code(r) == "not_a_member", (r.request.method, r.request.url, r.text)
    # a message id with the wrong conversation id never matches
    mine = await open_chat(client, outsider, a)
    for r in (
        await client.patch(f"/conversations/{mine}/messages/{m['id']}", headers=o, json={"body": "x"}),
        await client.delete(f"/conversations/{mine}/messages/{m['id']}", headers=o),
    ):
        assert r.status_code == 404
    for path in ("/admin/support", f"/admin/reports/{uuid.uuid4()}/messages"):
        assert (await client.get(path, headers=a["headers"], params={"reason": "curious"})).status_code == 403
    for path in ("/people?q=Test", "/me/chat-settings", f"/conversations/{conv}"):
        assert (await client.get(path)).status_code == 401
