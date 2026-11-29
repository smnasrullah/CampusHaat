"""Live channel against a real local server: auth, delivery to members only, typing, presence, session re-check,
limits, and the Redis broker between two workers (set TEST_REDIS_URL; CI does). The full two-container check is
tests/multiworker (make chat-test)."""
import asyncio
import json
import os
import uuid

import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from app.core import events, realtime
from app.core.db import SessionLocal
from tests import helpers as h
from tests.test_order_flow import place, world


async def open_socket(url: str, user: dict):
    ws = await connect(url)
    await ws.send(json.dumps({"type": "auth", "token": user["token"]}))
    ready = await receive(ws, "ready")
    return ws, ready


async def receive(ws, kind: str, timeout: float = 5.0) -> dict:
    """The next event of this kind (others are skipped)."""
    async with asyncio.timeout(timeout):
        while True:
            event = json.loads(await ws.recv())
            if event["type"] == kind:
                return event


async def nothing(ws, kind: str, seconds: float = 0.4) -> None:
    with pytest.raises(TimeoutError):
        await receive(ws, kind, seconds)


async def closed_with(ws, timeout: float = 5.0) -> int:
    async with asyncio.timeout(timeout):
        try:
            while True:
                await ws.recv()
        except ConnectionClosed as e:
            return e.rcvd.code


async def chat_between(client, a, b) -> str:
    return (await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"]})).json()["id"]


async def test_socket_needs_a_valid_token_as_the_first_frame(client, totp_clock, live_server, settings):
    u = await h.register(client, totp_clock)
    for frame in ("not json", json.dumps({"type": "ping"}), json.dumps({"type": "auth", "token": "forged"}), json.dumps({"type": "auth", "token": 5}), "[1]"):
        async with connect(live_server) as ws:
            await ws.send(frame)
            assert await closed_with(ws) == 4401, frame
    settings(ws_auth_seconds=0.2)
    async with connect(live_server) as ws:
        assert await closed_with(ws) == 4408
    # a token in the URL is not accepted
    async with connect(f"{live_server}?token={u['token']}") as ws:
        assert await closed_with(ws) == 4408


async def test_messages_reach_members_only(client, totp_clock, live_server):
    a, b, c = [await h.register(client, totp_clock) for _ in range(3)]
    conv = await chat_between(client, a, b)
    wa, _ = await open_socket(live_server, a)
    wb, _ = await open_socket(live_server, b)
    wc, _ = await open_socket(live_server, c)
    sent = (await client.post(f"/conversations/{conv}/messages", headers=a["headers"], json={"body": "বই আছে?"})).json()
    for ws in (wa, wb):  # the sender's other tabs get it too
        event = await receive(ws, "message")
        assert event["conversation_id"] == conv and event["message"] == sent
    await nothing(wc, "message")
    await client.post(f"/conversations/{conv}/read", headers=b["headers"])
    assert (await receive(wb, "read"))["conversation_id"] == conv
    for ws in (wa, wb, wc):
        await ws.close()


async def test_typing_and_presence_between_chat_partners_only(client, totp_clock, live_server):
    a, b, c = [await h.register(client, totp_clock) for _ in range(3)]
    conv = await chat_between(client, a, b)
    wa, ready = await open_socket(live_server, a)
    assert ready["online"] == []
    wc, _ = await open_socket(live_server, c)
    wb, ready_b = await open_socket(live_server, b)
    assert ready_b["online"] == [a["id"]]
    assert await receive(wa, "presence") == {"type": "presence", "user_id": b["id"], "online": True}
    await nothing(wc, "presence")
    rows = (await client.get("/conversations", headers=a["headers"])).json()
    assert rows[0]["participants"][0]["online"] is True

    await wb.send(json.dumps({"type": "typing", "conversation_id": conv}))
    assert await receive(wa, "typing") == {"type": "typing", "conversation_id": conv, "user_id": b["id"]}
    await wb.send(json.dumps({"type": "typing", "conversation_id": conv}))  # throttled
    await nothing(wa, "typing")
    await wc.send(json.dumps({"type": "typing", "conversation_id": conv}))  # not a member
    await nothing(wa, "typing")
    await wc.send(json.dumps({"type": "typing", "conversation_id": "junk"}))
    await wc.send(json.dumps({"type": "ping"}))
    await receive(wc, "pong")  # junk is ignored, the socket stays open

    # a second tab: closing one of two does not make the user offline
    wb2, _ = await open_socket(live_server, b)
    await wb2.close()
    await nothing(wa, "presence")
    await wb.close()
    assert await receive(wa, "presence") == {"type": "presence", "user_id": b["id"], "online": False}
    await wa.close()
    await wc.close()


async def test_blocked_pair_sees_no_typing_or_presence(client, totp_clock, live_server):
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    conv = await chat_between(client, a, b)
    await client.post("/blocks", headers=a["headers"], json={"user_id": b["id"]})
    wa, _ = await open_socket(live_server, a)
    wb, ready = await open_socket(live_server, b)
    assert ready["online"] == []
    await nothing(wa, "presence")
    await wb.send(json.dumps({"type": "typing", "conversation_id": conv}))
    await nothing(wa, "typing")
    assert (await client.get("/conversations", headers=b["headers"])).json()[0]["participants"][0]["online"] is False
    await wa.close()
    await wb.close()


async def test_order_updates_arrive_live_and_the_courier_joins(client, totp_clock, live_server):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    ws, _ = await open_socket(live_server, seller)
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    event = await receive(ws, "message")
    assert event["message"]["system_code"] == "order.placed"
    assert (await receive(ws, "notification"))["kind"] == "order_new"
    await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    assert (await receive(ws, "message"))["message"]["system_code"] == "order.awaiting_courier_selection"
    await ws.close()


async def test_logout_and_block_close_open_sockets(client, totp_clock, live_server, settings):
    settings(ws_revalidate_seconds=0.2)
    admin = await h.make_admin(client, totp_clock)
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    wa, _ = await open_socket(live_server, a)
    wb, _ = await open_socket(live_server, b)
    assert (await client.post("/me/sessions/revoke-all", headers=a["headers"], json={"keep_current": False})).status_code < 300
    assert await closed_with(wa) == 4401
    assert (await client.post(f"/admin/users/{b['id']}/block", headers=admin["headers"], json={"reason": "abuse"})).status_code < 300
    assert await closed_with(wb) == 4401
    async with connect(live_server) as ws:
        await ws.send(json.dumps({"type": "auth", "token": b["token"]}))
        assert await closed_with(ws) in (4401, 4403)


async def test_connection_cap_flood_and_idle(client, totp_clock, live_server, settings):
    settings(ws_connections_per_user=1)
    u = await h.register(client, totp_clock)
    first, _ = await open_socket(live_server, u)
    async with connect(live_server) as extra:
        await extra.send(json.dumps({"type": "auth", "token": u["token"]}))
        assert await closed_with(extra) == 4429
    for _ in range(60):
        try:
            await first.send(json.dumps({"type": "ping"}))
        except ConnectionClosed:
            break
    assert await closed_with(first) == 4429
    big, _ = await open_socket(live_server, u)  # the slot was freed
    await big.send("x" * 5000)
    assert await closed_with(big) == 4429
    settings(ws_idle_seconds=0.3)
    quiet, _ = await open_socket(live_server, u)
    assert await closed_with(quiet) == 4408


async def test_nothing_is_published_when_the_transaction_rolls_back():
    broker = realtime.get_broker()
    me = uuid.uuid4()
    conn = realtime.Connection(me)
    broker.hub.add(conn, 5)
    async with SessionLocal() as db:
        from sqlalchemy import text

        await db.execute(text("SELECT 1"))
        events.queue(db, [me], {"type": "message", "n": 1})
        await db.rollback()
        await db.execute(text("SELECT 1"))
        await db.commit()
        await events.drain()
        assert conn.queue.empty()
        await db.execute(text("SELECT 1"))
        events.queue(db, [me], {"type": "message", "n": 2})
        assert conn.queue.empty()  # not before the commit
        await db.commit()
    await events.drain()
    assert conn.queue.get_nowait()["n"] == 2


async def test_savepoints_neither_publish_early_nor_leak_rolled_back_events():
    from sqlalchemy import text

    conn = realtime.Connection(uuid.uuid4())
    realtime.get_broker().hub.add(conn, 5)
    me = uuid.UUID(conn.user_id)
    got = lambda: [conn.queue.get_nowait()["n"] for _ in range(conn.queue.qsize())]  # noqa: E731
    async with SessionLocal() as db:
        await db.execute(text("SELECT 1"))
        events.queue(db, [me], {"type": "message", "n": "before"})
        async with db.begin_nested():
            events.queue(db, [me], {"type": "message", "n": "kept"})
        await events.drain()
        assert got() == []  # releasing a savepoint commits nothing
        with pytest.raises(ValueError):
            async with db.begin_nested():
                events.queue(db, [me], {"type": "message", "n": "undone"})
                raise ValueError("savepoint rolls back")
        await db.commit()
    await events.drain()
    assert got() == ["before", "kept"]


def test_slow_reader_is_marked_for_closing():
    conn = realtime.Connection(uuid.uuid4())
    for i in range(realtime.QUEUE_SIZE + 1):
        conn.offer({"n": i})
    assert conn.overflowed.is_set()


@pytest.mark.parametrize("backend", ["memory", "redis"])
async def test_broker_contract(backend):
    """Two workers sharing one broker (Redis), or one worker (memory): events and presence."""
    if backend == "redis":
        url = os.environ.get("TEST_REDIS_URL")
        if not url:
            pytest.skip("TEST_REDIS_URL not set")
        channel = f"test:{uuid.uuid4().hex}"
        one, two = realtime.RedisBroker(url, channel=channel), realtime.RedisBroker(url, channel=channel)
    else:
        one = two = realtime.MemoryBroker()
    try:
        await one.start()
        await two.start()
        alice, bob = uuid.uuid4(), uuid.uuid4()
        on_two = realtime.Connection(bob)
        two.hub.add(on_two, 5)
        await one.publish([bob], {"type": "message", "body": "গণিত"})  # published on one worker, delivered by the other
        assert (await asyncio.wait_for(on_two.queue.get(), 3))["body"] == "গণিত"
        await one.publish([alice], {"type": "message"})
        await asyncio.sleep(0.2)
        assert on_two.queue.empty()

        a = str(alice)
        assert await one.presence_touch(a, "c1") is True
        assert await two.presence_touch(a, "c2") is False  # already online elsewhere
        assert await two.online([a, str(bob)]) == {a}
        assert await one.presence_drop(a, "c1") is False
        assert await two.presence_drop(a, "c2") is True
        assert await one.online([a]) == set()
    finally:
        await one.close()
        if two is not one:
            await two.close()
