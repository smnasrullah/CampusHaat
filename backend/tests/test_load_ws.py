"""Load check of the live channel: 100 sockets (50 accepted chats of two), every sender posts over HTTP and we time
the arrival on the partner's socket. Prints p50 / p95 / max; fails if p95 is over LOAD_P95_MS (default 1500 ms).

Not part of the normal run (marker `load`):  pytest -m load -s tests/test_load_ws.py      (make load-ws)
Runs on the throwaway test database only: accounts and sessions are made directly, never through a real DB.
"""
import asyncio
import json
import os
import statistics
import time
import uuid

import pytest
from websockets.asyncio.client import connect

from app.core.db import SessionLocal
from app.core.security import blind_index, create_jwt, encrypt_str
from app.models import User
from app.models.enums import AccountStatus, ConversationKind
from app.models.identity import UserSession
from app.services import chat

SOCKETS = int(os.environ.get("LOAD_SOCKETS", "100"))
P95_MS = float(os.environ.get("LOAD_P95_MS", "1500"))

pytestmark = pytest.mark.load


async def _accounts(n: int) -> list[tuple[str, dict]]:
    out = []
    async with SessionLocal() as db:
        for i in range(n):
            tag = uuid.uuid4().hex[:10]
            email, phone = f"load{tag}@example.com", f"+8801{int(tag, 16) % 10**9:09d}"
            u = User(
                email_enc=encrypt_str(email), email_idx=blind_index(email), phone_enc=encrypt_str(phone), phone_idx=blind_index(phone),
                password_hash="!", full_name=f"Load {i}", status=AccountStatus.ACTIVE,
            )
            db.add(u)
            await db.flush()
            s = UserSession(user_id=u.id, device_hash="load", ip="127.0.0.1", user_agent="load")
            db.add(s)
            await db.flush()
            token = create_jwt(str(u.id), "access", 30, extra={"sid": str(s.id)})
            out.append((str(u.id), {"Authorization": f"Bearer {token}"}))
        await db.commit()
    return out


async def _chats(pairs: list[tuple[str, str]]) -> list[str]:
    ids = []
    async with SessionLocal() as db:
        for a, b in pairs:
            conv = await chat._create(db, ConversationKind.DIRECT, None, [uuid.UUID(a), uuid.UUID(b)], created_by=uuid.UUID(a))
            ids.append(str(conv.id))
        await db.commit()
    return ids


async def test_100_sockets_fan_out_p95(client, live_server):
    people = await _accounts(SOCKETS)
    pairs = [(people[i][0], people[i + 1][0]) for i in range(0, SOCKETS - 1, 2)]
    convs = await _chats(pairs)
    headers = dict(people)

    t0 = time.perf_counter()
    sockets: dict[str, object] = {}

    async def open_one(uid: str):
        ticket = (await client.post("/ws/ticket", headers=headers[uid])).json()["ticket"]
        ws = await connect(live_server, max_queue=None)
        await ws.send(json.dumps({"type": "auth", "ticket": ticket}))
        while json.loads(await ws.recv())["type"] != "ready":
            pass
        sockets[uid] = ws

    await asyncio.gather(*(open_one(uid) for uid, _ in people))
    connect_s = time.perf_counter() - t0

    end_to_end: list[float] = []  # POST sent -> partner's socket has it (includes the database write)
    fan_out: list[float] = []  # POST answered (committed) -> partner's socket has it (the live path alone)

    async def one_round(conv: str, sender: str, receiver: str):
        ws = sockets[receiver]
        marker = uuid.uuid4().hex
        start = time.perf_counter()
        r = await client.post(f"/conversations/{conv}/messages", headers=headers[sender], json={"body": f"load {marker}", "client_msg_id": f"load-{marker}"})
        committed = time.perf_counter()
        assert r.status_code == 201, r.text
        async with asyncio.timeout(10):
            while True:
                e = json.loads(await ws.recv())
                if e["type"] == "message" and e["message"]["body"].endswith(marker):
                    break
        now = time.perf_counter()
        end_to_end.append((now - start) * 1000)
        fan_out.append((now - committed) * 1000)

    for _ in range(3):  # three rounds, every chat sends at the same moment
        await asyncio.gather(*(one_round(c, a, b) for c, (a, b) in zip(convs, pairs, strict=True)))

    for ws in sockets.values():
        await ws.close()

    def stats(xs: list[float]) -> tuple[float, float, float]:
        xs = sorted(xs)
        return statistics.median(xs), xs[max(0, int(len(xs) * 0.95) - 1)], xs[-1]

    e50, e95, emax = stats(end_to_end)
    f50, f95, fmax = stats(fan_out)
    print(
        f"\nLOAD sockets={len(sockets)} chats={len(convs)} messages={len(end_to_end)} connect_all={connect_s:.2f}s"
        f"\nLOAD end_to_end p50={e50:.0f}ms p95={e95:.0f}ms max={emax:.0f}ms (bursts of {len(convs)} sends at once)"
        f"\nLOAD fan_out    p50={f50:.0f}ms p95={f95:.0f}ms max={fmax:.0f}ms"
    )
    assert len(sockets) == SOCKETS
    assert f95 <= P95_MS
