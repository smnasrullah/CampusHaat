"""Idempotency-Key for money endpoints.

The key row is written in the SAME transaction as the money work: if the work fails, the key disappears with it
and the client may retry; if it succeeds, a retry with the same key + same body replays the stored response
(nothing is done twice), and the same key with a different body is refused.
"""
from __future__ import annotations

import hashlib
import json
import uuid
from typing import Any

from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import bad_request, conflict
from app.models import IdempotencyKey, UsedTrxId
from app.models.enums import PaymentMethod

KEY_MIN, KEY_MAX = 8, 100


def check_key(key: str | None) -> str:
    if not key or not (KEY_MIN <= len(key) <= KEY_MAX) or not all(ch.isalnum() or ch in "-_" for ch in key):
        raise bad_request("idempotency_key_required", "Send an Idempotency-Key header (8-100 letters, digits, - or _)")
    return key


def _hash(payload: Any) -> str:
    return hashlib.sha256(json.dumps(jsonable_encoder(payload), sort_keys=True, default=str).encode()).hexdigest()


async def stored(db: AsyncSession, user_id: uuid.UUID, scope: str, key: str | None, payload: Any) -> JSONResponse | None:
    """The stored response for this key and body, or None if the request was not done yet. Lets a route skip a check
    (e.g. a one-time code that was already used) for a retry of work that is already done."""
    key = check_key(key)
    stmt = select(IdempotencyKey).where(IdempotencyKey.user_id == user_id, IdempotencyKey.scope == scope, IdempotencyKey.key == key)
    row = (await db.execute(stmt)).scalar_one_or_none()
    if row is None:
        return None
    if row.request_hash != _hash(payload):
        raise conflict("idempotency_key_reused", "This Idempotency-Key was used for a different request")
    if row.status_code is None:  # pragma: no cover - only visible if a crashed request committed half-way
        raise conflict("idempotency_in_progress")
    return JSONResponse(status_code=row.status_code, content=row.response_json, headers={"Idempotent-Replayed": "true"})


async def begin(db: AsyncSession, user_id: uuid.UUID, scope: str, key: str | None, payload: Any) -> IdempotencyKey | JSONResponse:
    """Return a stored response to replay, or a fresh key row to finish() once the work is done."""
    key = check_key(key)
    h = _hash(payload)
    if (replay := await stored(db, user_id, scope, key, payload)) is not None:
        return replay
    row = IdempotencyKey(user_id=user_id, scope=scope, key=key, request_hash=h)
    try:
        async with db.begin_nested():
            db.add(row)
    except IntegrityError as e:  # the same key is being processed by a concurrent request right now
        raise conflict("idempotency_in_progress", "The same request is already being processed") from e
    return row


def finish(row: IdempotencyKey, result: Any, status_code: int = 200) -> Any:
    row.status_code = status_code
    row.response_json = jsonable_encoder(result)
    return result


async def claim_trx(db: AsyncSession, method: PaymentMethod, trx_id: str, used_for: str, ref_id: uuid.UUID) -> str:
    """Register a TrxID platform-wide (payments in, payouts and refunds out). A TrxID can never be used twice."""
    trx = trx_id.strip().upper()
    if (await db.execute(select(UsedTrxId.trx_id).where(UsedTrxId.method == method, UsedTrxId.trx_id == trx))).first():
        raise bad_request("trx_already_used", "This transaction ID was already used")
    try:
        async with db.begin_nested():
            db.add(UsedTrxId(method=method, trx_id=trx, used_for=used_for, ref_id=ref_id))
    except IntegrityError as e:
        raise bad_request("trx_already_used", "This transaction ID was already used") from e
    return trx
