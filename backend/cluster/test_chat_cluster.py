"""Chat across two API workers sharing one database and one Redis (`make chat-test`).

Alice talks to worker 1, Bob to worker 2: everything one does must reach the other through Redis.
"""
import asyncio
import json
import os
import uuid

import httpx
import pytest
from sqlalchemy import update
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from app.core.db import SessionLocal
from app.models import UserSession
from app.models.base import utcnow
from cluster.seed import make_users

pytestmark = pytest.mark.skipif(not os.environ.get("CLUSTER_API1"), reason="runs inside docker-compose.chattest.yml")


def api(which: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(base_url=os.environ[f"CLUSTER_{which}"] + "/api/v1", timeout=15)


def auth(user: dict) -> dict:
    return {"Authorization": f"Bearer {user['token']}"}


async def socket(which: str, user: dict, ticket_from: str | None = None):
    """Tickets live in Redis: one asked from either worker opens a socket on the other."""
    async with api(ticket_from or ("API2" if which == "API1" else "API1")) as c:
        r = await c.post("/ws/ticket", headers=auth(user))
        assert r.status_code == 200, r.text
    ws = await connect(os.environ[f"CLUSTER_{which}"].replace("http", "ws", 1) + "/api/v1/ws")
    await ws.send(json.dumps({"type": "auth", "ticket": r.json()["ticket"]}))
    return ws, await receive(ws, "ready")


async def receive(ws, kind: str, timeout: float = 8.0) -> dict:
    async with asyncio.timeout(timeout):
        while True:
            event = json.loads(await ws.recv())
            if event["type"] == kind:
                return event


async def nothing(ws, kind: str, seconds: float = 1.0) -> None:
    with pytest.raises(TimeoutError):
        await receive(ws, kind, seconds)


async def pair() -> tuple[dict, dict, str]:
    """An accepted chat (between strangers a direct chat starts as a message request)."""
    alice, bob = await make_users(2)
    async with api("API1") as c, api("API2") as other:
        r = await c.post("/conversations", headers=auth(alice), json={"other_user_id": bob["id"]})
        assert r.status_code == 201, r.text
        assert (await other.post(f"/conversations/{r.json()['id']}/request/accept", headers=auth(bob))).status_code == 204
    return alice, bob, r.json()["id"]


async def test_messages_cross_workers_in_both_directions():
    alice, bob, conv = await pair()
    (eve,) = await make_users(1)
    wa, _ = await socket("API1", alice)
    wb, _ = await socket("API2", bob)
    we, _ = await socket("API2", eve)
    async with api("API1") as one, api("API2") as two:
        for client, sender, text in ((one, alice, "worker 1 থেকে"), (two, bob, "worker 2 থেকে")):
            r = await client.post(f"/conversations/{conv}/messages", headers=auth(sender), json={"body": text})
            assert r.status_code == 201, r.text
            for ws in (wa, wb):  # the other side, and the sender's own sockets
                event = await receive(ws, "message")
                assert event["message"] == r.json() and event["conversation_id"] == conv
        await nothing(we, "message")
        # unread counts and history are the same from either worker
        assert (await two.get("/conversations/unread", headers=auth(alice))).json()["messages"] == 1
        history = (await one.get(f"/conversations/{conv}/messages", headers=auth(bob))).json()
        assert [m["body"] for m in history] == ["worker 1 থেকে", "worker 2 থেকে"]
        assert (await receive(wb, "read"))["conversation_id"] == conv  # read on worker 1, tab on worker 2 told
    for ws in (wa, wb, we):
        await ws.close()


async def test_many_messages_arrive_once_and_in_order():
    alice, bob, conv = await pair()
    wb, _ = await socket("API2", bob)
    async with api("API1") as one:
        for i in range(20):
            assert (await one.post(f"/conversations/{conv}/messages", headers=auth(alice), json={"body": str(i)})).status_code == 201
    got = [(await receive(wb, "message"))["message"]["body"] for _ in range(20)]
    assert got == [str(i) for i in range(20)]
    await nothing(wb, "message")
    await wb.close()


async def test_typing_and_presence_cross_workers():
    alice, bob, conv = await pair()
    wa, ready = await socket("API1", alice)
    assert ready["online"] == []
    wb, ready = await socket("API2", bob)
    assert ready["online"] == [alice["id"]]
    assert (await receive(wa, "presence")) == {"type": "presence", "user_id": bob["id"], "online": True}
    async with api("API1") as one:  # worker 1 knows about a socket held by worker 2
        assert (await one.get("/conversations", headers=auth(alice))).json()[0]["participants"][0]["online"] is True
    await wa.send(json.dumps({"type": "typing", "conversation_id": conv}))
    assert (await receive(wb, "typing"))["user_id"] == alice["id"]
    second, _ = await socket("API1", bob)  # one user, sockets on both workers
    await wb.close()
    await nothing(wa, "presence")
    await second.close()
    assert (await receive(wa, "presence"))["online"] is False
    await wa.close()


async def test_rate_limit_is_shared_by_the_workers():
    alice, bob, conv = await pair()
    async with api("API1") as one, api("API2") as two:
        codes = []
        for i in range(32):
            r = await (one if i % 2 else two).post(f"/conversations/{conv}/messages", headers=auth(alice), json={"body": "x"})
            codes.append(r.status_code)
    assert codes[:30] == [201] * 30 and codes[30:] == [429, 429], codes


async def test_revoked_login_closes_the_socket_on_the_other_worker():
    alice, _, _ = await pair()
    wa, _ = await socket("API2", alice)
    async with SessionLocal() as db:
        await db.execute(update(UserSession).where(UserSession.id == uuid.UUID(alice["session"])).values(revoked_at=utcnow()))
        await db.commit()
    with pytest.raises(ConnectionClosed) as closed:
        await receive(wa, "never", 10)
    assert closed.value.rcvd.code == 4401


async def test_through_the_load_balancer():
    users = await make_users(8)
    listener = users[0]
    async with api("LB") as lb:
        convs = []
        for other in users[1:]:
            r = await lb.post("/conversations", headers=auth(other), json={"other_user_id": listener["id"]})
            convs.append(r.json()["id"])
            assert (await lb.post(f"/conversations/{convs[-1]}/request/accept", headers=auth(listener))).status_code == 204
        sockets = [(await socket("LB", listener))[0] for _ in range(4)]  # spread over both workers
        for other, conv in zip(users[1:], convs, strict=True):
            assert (await lb.post(f"/conversations/{conv}/messages", headers=auth(other), json={"body": conv})).status_code == 201
        for ws in sockets:
            assert {(await receive(ws, "message"))["conversation_id"] for _ in convs} == set(convs)
            await ws.close()
