"""The live channel: one WebSocket per browser tab, at {api}/ws.

Auth: the FIRST frame is {"type": "auth", "ticket": <ticket from POST /ws/ticket>}: single-use, WS_TICKET_SECONDS
(core/wsticket.py). Never the access token, never in the URL (proxies log URLs). A browser Origin that is not one of
CORS_ORIGINS is refused. The session and account are re-checked every WS_REVALIDATE_SECONDS, so logout / block take
effect on open sockets. Membership is checked against the database on EVERY client event.

Client -> server: auth, ping, typing {conversation_id}, delivered {conversation_id, seq}. Messages are SENT over HTTP
(idempotent with client_msg_id), so retries and the offline queue share one auth and rate-limit path.
Server -> client: ready, pong, message, message_edited, message_deleted, receipt, conversation, support, typing,
presence, read, notification, resync.
Close codes: 4401 sign in again, 4403 not allowed, 4408 silent too long, 4429 too many, 1013 reading too slowly or
Redis pub/sub down (try again later). uvicorn sends 1012 to every socket when the server shuts down (deploy).
"""
import asyncio
import json
import logging
import time
import uuid

from fastapi import APIRouter, Request, Response, WebSocket, WebSocketDisconnect

from app.core import realtime, wsticket
from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.deps import session_still_valid
from app.core.errors import AppError
from app.core.ratelimit import check_limit
from app.core.net import rate_key_ip
from app.schemas.api import RealtimeDropIn
from app.services import chat

router = APIRouter(tags=["realtime"])
log = logging.getLogger("campushaat.realtime")

MAX_FRAME = 4096
FRAMES_PER_10S = 40
TYPING_EVERY = 2.0


def origin_allowed(ws: WebSocket) -> bool:
    """Browsers always send Origin: a foreign page must not open our socket. Non-browser clients send none."""
    origin = ws.headers.get("origin")
    return origin is None or origin.rstrip("/") in {o.rstrip("/") for o in get_settings().cors_origins}


async def _authenticate(ws: WebSocket) -> tuple[uuid.UUID, uuid.UUID] | int:
    """(user id, session id), or the close code."""
    try:
        raw = await asyncio.wait_for(ws.receive_text(), get_settings().ws_auth_seconds)
        frame = json.loads(raw) if len(raw) <= MAX_FRAME else None
        ticket = frame["ticket"] if frame.get("type") == "auth" else None
        if not isinstance(ticket, str):
            return 4401
    except TimeoutError:
        return 4408
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return 4401
    found = await wsticket.redeem(ticket)
    if found is None:
        return 4401
    async with SessionLocal() as db:
        if not await session_still_valid(db, *found):
            return 4401
    return found


class _Socket:
    def __init__(self, ws: WebSocket, user_id: uuid.UUID, session_id: uuid.UUID) -> None:
        self.ws, self.user_id, self.session_id = ws, user_id, session_id
        self.conn = realtime.Connection(user_id)
        self.frames: list[float] = []
        self.typed: dict[uuid.UUID, float] = {}

    async def write(self) -> None:
        while True:
            await self.ws.send_json(await self.conn.queue.get())

    async def handle(self, raw: str) -> int | None:
        """A close code, or None to carry on."""
        now = time.monotonic()
        self.frames = [t for t in self.frames if t > now - 10]
        self.frames.append(now)
        if len(raw) > MAX_FRAME or len(self.frames) > FRAMES_PER_10S:
            return 4429
        try:
            frame = json.loads(raw)
            kind = frame["type"]
        except (ValueError, KeyError, TypeError, RecursionError):
            return None  # ignore junk
        broker = realtime.get_broker()
        if kind == "ping":
            await broker.presence_touch(self.conn.user_id, self.conn.id)
            self.conn.offer({"type": "pong"})
        elif kind == "typing":
            try:
                conv_id = uuid.UUID(str(frame.get("conversation_id")))
            except ValueError:
                return None
            if now - self.typed.get(conv_id, float("-inf")) < TYPING_EVERY:
                return None
            self.typed[conv_id] = now
            async with SessionLocal() as db:
                audience = await chat.typing_audience(db, conv_id, self.user_id)  # empty for non-members
            if audience:
                await broker.publish(audience, {"type": "typing", "conversation_id": str(conv_id), "user_id": self.conn.user_id})
        elif kind == "delivered":
            try:
                conv_id, seq = uuid.UUID(str(frame.get("conversation_id"))), int(frame.get("seq"))
            except (ValueError, TypeError):
                return None
            async with SessionLocal() as db:
                try:
                    member = await chat.get_member(db, conv_id, self.user_id)  # membership, every time
                except AppError:
                    return None
                await chat.mark_delivered(db, member, max(seq, 0))
        return None

    async def run(self) -> int | None:
        """Read until something ends the connection. Returns the close code (None: the client left)."""
        s = get_settings()
        writer = asyncio.create_task(self.write())
        overflow = asyncio.create_task(self.conn.overflowed.wait())
        reader: asyncio.Task | None = None
        last_frame = checked = time.monotonic()
        try:
            while True:
                reader = reader or asyncio.create_task(self.ws.receive_text())
                tick = max(0.05, min(checked + s.ws_revalidate_seconds, last_frame + s.ws_idle_seconds) - time.monotonic())
                done, _ = await asyncio.wait({reader, writer, overflow}, timeout=tick, return_when=asyncio.FIRST_COMPLETED)
                now = time.monotonic()
                if now - checked >= s.ws_revalidate_seconds:
                    checked = now
                    async with SessionLocal() as db:
                        if not await session_still_valid(db, self.user_id, self.session_id):
                            return 4401
                if overflow in done:
                    return 1013
                if writer in done:
                    return None  # sending failed: the client is gone
                if reader in done:
                    raw, reader = reader.result(), None
                    last_frame = now
                    if (code := await self.handle(raw)) is not None:
                        return code
                elif now - last_frame >= s.ws_idle_seconds:
                    return 4408
        except (WebSocketDisconnect, RuntimeError, KeyError):  # gone, or a binary frame
            return None
        finally:
            for task in (writer, overflow, reader):
                if task:
                    task.cancel()
            await asyncio.gather(*(t for t in (writer, overflow, reader) if t), return_exceptions=True)


async def _announce(user_id: uuid.UUID, online: bool) -> None:
    async with SessionLocal() as db:
        audience = await chat.presence_audience(db, user_id)
    if audience:
        await realtime.get_broker().publish(audience, {"type": "presence", "user_id": str(user_id), "online": online})


async def _close(ws: WebSocket, code: int) -> None:
    try:
        await ws.close(code=code)
    except (RuntimeError, WebSocketDisconnect, OSError):  # already closed
        pass


@router.websocket("/ws")
async def live(ws: WebSocket):
    s = get_settings()
    await ws.accept()  # accept first: a browser only sees the close code of an accepted socket
    if not origin_allowed(ws):
        return await _close(ws, 4403)
    try:
        await check_limit("ws_connect", rate_key_ip(ws), s.ws_connects_per_ip_per_minute, 60)
        auth = await _authenticate(ws)
        if isinstance(auth, int):
            return await _close(ws, auth)
    except AppError:  # rate limited (or the rate-limit store is down)
        return await _close(ws, 4429)
    except WebSocketDisconnect:
        return None
    broker = realtime.get_broker()
    try:
        await broker.start()
    except AppError:  # Redis pub/sub is down: "try again later"; the client backs off and polls meanwhile
        log.warning("realtime.refused reason=broker_unavailable")
        return await _close(ws, 1013)

    sock = _Socket(ws, *auth)
    if not broker.hub.add(sock.conn, s.ws_connections_per_user):
        return await _close(ws, 4429)
    uid = sock.conn.user_id
    try:
        came_online = await broker.presence_touch(uid, sock.conn.id)
        async with SessionLocal() as db:
            audience = await chat.presence_audience(db, sock.user_id)
        # queued before any later event, so it is the first frame the client gets
        sock.conn.offer({"type": "ready", "online": sorted(await broker.online(str(u) for u in audience))})
        if came_online:
            await _announce(sock.user_id, True)
        code = await sock.run()
        if code is not None:
            await _close(ws, code)
    finally:
        broker.hub.remove(sock.conn)
        if await broker.presence_drop(uid, sock.conn.id):
            async with SessionLocal() as db:
                await chat.note_offline(db, sock.user_id)
            await _announce(sock.user_id, False)


@router.post("/telemetry/realtime", status_code=204)
async def realtime_drop(body: RealtimeDropIn, request: Request) -> Response:
    """Public on purpose (a browser whose session just broke still reports), rate-limited per IP. One log line with
    reason codes only: no user, no IP, no URL. docs/RUNBOOK.md says what the numbers mean."""
    await check_limit("telemetry", rate_key_ip(request), get_settings().telemetry_per_ip_per_minute, 60)
    log.info("realtime.drop code=%d attempt=%d connected_ms=%d hidden=%s", body.code, body.attempt, body.connected_ms, body.hidden)
    return Response(status_code=204)
