"""Short-lived, single-use WebSocket tickets.

The browser asks POST /ws/ticket (normal bearer auth) and sends the ticket as the socket's FIRST frame. So the
long-lived access token never travels over the socket and never appears in a URL, and a leaked ticket is useless after
WS_TICKET_SECONDS or after its first use. Only a hash of the ticket is stored (KV: Redis in production).
"""
from __future__ import annotations

import hashlib
import secrets
import uuid

from app.core.config import get_settings
from app.core.kv import get_kv


def _key(ticket: str) -> str:
    return "ws:ticket:" + hashlib.sha256(ticket.encode()).hexdigest()


async def issue(user_id: uuid.UUID, session_id: uuid.UUID) -> str:
    ticket = secrets.token_urlsafe(32)
    await get_kv().set(_key(ticket), f"{user_id}:{session_id}", get_settings().ws_ticket_seconds)
    return ticket


async def redeem(ticket: str) -> tuple[uuid.UUID, uuid.UUID] | None:
    """(user id, session id) once; None if unknown, expired or already used."""
    if not isinstance(ticket, str) or not 20 <= len(ticket) <= 100:
        return None
    key = _key(ticket)
    # claim first, so two sockets racing with one ticket cannot both win
    if not await get_kv().set_nx(key + ":used", "1", get_settings().ws_ticket_seconds):
        return None
    value = await get_kv().get(key)
    await get_kv().delete(key)
    if not value:
        return None
    uid, _, sid = value.partition(":")
    try:
        return uuid.UUID(uid), uuid.UUID(sid)
    except ValueError:
        return None
