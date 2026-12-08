"""Message status (Phase 23-0): delivered / read marks with their time ("Seen 14:32"), the message.delivered and
message.read events (no plaintext), and the read-receipt, typing and last-seen privacy switches, which work both ways
(off = you neither send nor see)."""
import uuid
from datetime import timedelta

from sqlalchemy import update

from app.core import events, realtime
from app.core.db import SessionLocal
from app.models import User
from app.models.base import utcnow
from app.services import chat
from tests import helpers as h
from tests.test_chat import code, conversation, open_chat, pair, say

ALLOWED_KEYS = {"type", "conversation_id", "seq", "at"}


def listen(user: dict) -> realtime.Connection:
    conn = realtime.Connection(uuid.UUID(user["id"]))
    realtime.get_broker().hub.add(conn, 50)
    return conn


async def got(conn: realtime.Connection, kind: str) -> list[dict]:
    await events.drain()
    out = []
    while not conn.queue.empty():
        e = conn.queue.get_nowait()
        if e["type"] == kind:
            out.append(e)
    return out


async def receipt(client, user, conv, mid):
    return await client.get(f"/conversations/{conv}/messages/{mid}/receipt", headers=user["headers"])


async def settings_of(client, user, **changes):
    r = await client.put("/me/chat-settings", headers=user["headers"], json=changes)
    assert r.status_code == 200, r.text
    return r.json()


async def test_sent_delivered_seen_with_times_and_events_without_text(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    ear = listen(a)
    m = (await say(client, a, conv, "গোপন কথা")).json()
    assert (await receipt(client, a, conv, m["id"])).json() == {"delivered_at": None, "read_at": None}

    assert (await client.post(f"/conversations/{conv}/delivered", headers=b["headers"], json={"seq": m["seq"]})).status_code == 204
    [d] = await got(ear, "message.delivered")
    assert set(d) <= ALLOWED_KEYS and d["conversation_id"] == conv and d["seq"] == m["seq"]
    r = (await receipt(client, a, conv, m["id"])).json()
    assert r["delivered_at"] and r["read_at"] is None

    await client.post(f"/conversations/{conv}/read", headers=b["headers"], json={"seq": m["seq"]})
    [e] = await got(ear, "message.read")
    assert set(e) <= ALLOWED_KEYS and "গোপন" not in str(e)
    r = (await receipt(client, a, conv, m["id"])).json()
    assert r["read_at"] and r["delivered_at"] <= r["read_at"]
    assert (await conversation(client, a, conv))["others_read_seq"] == m["seq"]

    # a later message read later keeps its own time; the first keeps the first
    m2 = (await say(client, a, conv, "again")).json()
    first = r["read_at"]
    await client.post(f"/conversations/{conv}/read", headers=b["headers"])
    assert (await receipt(client, a, conv, m["id"])).json()["read_at"] == first
    assert (await receipt(client, a, conv, m2["id"])).json()["read_at"] >= first


async def test_reading_marks_delivered_too_and_marks_never_go_back(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    m1, m2 = (await say(client, a, conv, "1")).json(), (await say(client, a, conv, "2")).json()
    await client.post(f"/conversations/{conv}/read", headers=b["headers"], json={"seq": m2["seq"]})  # read range up to m2
    for m in (m1, m2):
        r = (await receipt(client, a, conv, m["id"])).json()
        assert r["delivered_at"] and r["read_at"]
    await client.post(f"/conversations/{conv}/read", headers=b["headers"], json={"seq": m1["seq"]})  # an older tab
    assert (await conversation(client, a, conv))["others_read_seq"] == m2["seq"]


async def test_read_receipts_off_hides_them_both_ways(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    ear_a, ear_b = listen(a), listen(b)
    await settings_of(client, b, read_receipts=False)
    m = (await say(client, a, conv, "hi")).json()
    await client.post(f"/conversations/{conv}/read", headers=b["headers"])
    assert await got(ear_a, "message.read") == []  # b does not send them
    assert (await receipt(client, a, conv, m["id"])).json()["read_at"] is None
    assert (await receipt(client, a, conv, m["id"])).json()["delivered_at"]  # delivered is not private
    reply = (await say(client, b, conv, "yo")).json()
    await client.post(f"/conversations/{conv}/read", headers=a["headers"])
    assert await got(ear_b, "message.read") == []  # and does not see them
    assert (await receipt(client, b, conv, reply["id"])).json()["read_at"] is None
    assert (await conversation(client, b, conv))["others_read_seq"] is None


async def test_typing_off_neither_sends_nor_sees(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = uuid.UUID(await open_chat(client, a, b))
    ua, ub = uuid.UUID(a["id"]), uuid.UUID(b["id"])
    async with SessionLocal() as db:
        assert await chat.typing_audience(db, conv, ua) == [ub]
    await settings_of(client, b, show_typing=False)
    async with SessionLocal() as db:
        assert await chat.typing_audience(db, conv, ub) == []  # b's typing goes nowhere
        assert await chat.typing_audience(db, conv, ua) == []  # and b sees nobody's
    await settings_of(client, b, show_typing=True)
    await settings_of(client, a, show_typing=False)
    async with SessionLocal() as db:
        assert await chat.typing_audience(db, conv, ub) == []


async def test_last_seen_needs_both_and_is_hidden_while_online(client, totp_clock):
    a, b = await pair(client, totp_clock)
    conv = await open_chat(client, a, b)
    seen = utcnow() - timedelta(minutes=7)
    async with SessionLocal() as db:
        await db.execute(update(User).where(User.id == uuid.UUID(b["id"])).values(last_seen_at=seen))
        await db.commit()
    them = lambda row: next(p for p in row["participants"] if p["id"] == b["id"])  # noqa: E731
    assert them(await conversation(client, a, conv))["last_seen_at"] is not None
    await settings_of(client, a, show_last_seen=False)
    assert them(await conversation(client, a, conv))["last_seen_at"] is None  # a hides theirs: sees nobody's
    await settings_of(client, a, show_last_seen=True)
    await settings_of(client, b, show_last_seen=False)
    assert them(await conversation(client, a, conv))["last_seen_at"] is None


async def test_going_offline_stamps_last_seen(client, totp_clock):
    u = await h.register(client, totp_clock)
    async with SessionLocal() as db:
        await chat.note_offline(db, uuid.UUID(u["id"]))
    async with SessionLocal() as db:
        user = await db.get(User, uuid.UUID(u["id"]))
        assert user.last_seen_at is not None and utcnow() - user.last_seen_at < timedelta(minutes=1)


async def test_settings_answer_all_switches_and_accept_partial_changes(client, totp_clock):
    u = await h.register(client, totp_clock)
    full = (await client.get("/me/chat-settings", headers=u["headers"])).json()
    assert full == {"read_receipts": True, "show_online": True, "show_typing": True, "show_last_seen": True}
    assert (await settings_of(client, u, show_typing=False))["show_typing"] is False
    assert (await settings_of(client, u, read_receipts=False, show_online=True)) == {"read_receipts": False, "show_online": True, "show_typing": False, "show_last_seen": True}


async def test_receipt_is_for_my_own_message_in_my_chat_only(client, totp_clock):
    a, b = await pair(client, totp_clock)
    outsider = await h.register(client, totp_clock)
    conv = await open_chat(client, a, b)
    mine = (await say(client, a, conv, "x")).json()
    r = await receipt(client, outsider, conv, mine["id"])
    assert r.status_code == 403 and code(r) == "not_a_member"
    r = await receipt(client, b, conv, mine["id"])  # a member, but not the sender
    assert r.status_code == 404 and code(r) == "message_not_found"
    r = await receipt(client, a, conv, uuid.uuid4())
    assert r.status_code == 404 and code(r) == "message_not_found"
    other_conv = await open_chat(client, a, outsider)
    r = await receipt(client, a, other_conv, mine["id"])  # right id, wrong chat
    assert r.status_code == 404
    assert (await client.get(f"/conversations/{conv}/messages/{mine['id']}/receipt")).status_code == 401
