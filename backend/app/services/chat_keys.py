"""Per-conversation data keys and message sealing on top of core/msgcrypto.py.

Every read or write of a message body goes through `seal_text` / `open_text` here, so the associated data is built in
one place. Unwrapped keys are cached in this process for DEK_CACHE_SECONDS (a Fernet unwrap per message would be
wasteful); the cache holds keys only, never plaintext. `forget()` empties it (tests, key rotation).
"""
from __future__ import annotations

import time
import uuid
from collections import OrderedDict
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import msgcrypto
from app.models import ConversationKey, Message, MessageRevision, SupportNote

DEK_CACHE_SECONDS = 300
DEK_CACHE_SIZE = 4096
CURRENT_VERSION = 1

_cache: OrderedDict[tuple[uuid.UUID, int], tuple[bytes, float]] = OrderedDict()


def forget() -> None:
    _cache.clear()


def _remember(key: tuple[uuid.UUID, int], dek: bytes) -> None:
    _cache[key] = (dek, time.monotonic() + DEK_CACHE_SECONDS)
    _cache.move_to_end(key)
    while len(_cache) > DEK_CACHE_SIZE:
        _cache.popitem(last=False)


def _cached(key: tuple[uuid.UUID, int]) -> bytes | None:
    hit = _cache.get(key)
    if hit is None or hit[1] < time.monotonic():
        _cache.pop(key, None)
        return None
    return hit[0]


async def create_key(db: AsyncSession, conversation_id: uuid.UUID) -> None:
    """Called once, when the conversation is created."""
    dek = msgcrypto.new_dek()
    w = msgcrypto.wrapper()
    db.add(ConversationKey(conversation_id=conversation_id, version=CURRENT_VERSION, wrapped_dek=w.wrap(dek), kek_id=w.kek_id))
    _remember((conversation_id, CURRENT_VERSION), dek)


async def deks(db: AsyncSession, wanted: Iterable[tuple[uuid.UUID, int]]) -> dict[tuple[uuid.UUID, int], bytes]:
    """The data keys for (conversation, version) pairs, in one query for the ones not cached."""
    out: dict[tuple[uuid.UUID, int], bytes] = {}
    missing: set[tuple[uuid.UUID, int]] = set()
    for k in set(wanted):
        dek = _cached(k)
        if dek is None:
            missing.add(k)
        else:
            out[k] = dek
    if missing:
        rows = (await db.execute(select(ConversationKey).where(ConversationKey.conversation_id.in_({c for c, _ in missing})))).scalars()
        w = msgcrypto.wrapper()
        for row in rows:
            k = (row.conversation_id, row.version)
            if k in missing:
                out[k] = w.unwrap(row.wrapped_dek)
                _remember(k, out[k])
    return out


async def dek(db: AsyncSession, conversation_id: uuid.UUID, version: int = CURRENT_VERSION) -> bytes:
    return (await deks(db, [(conversation_id, version)]))[(conversation_id, version)]


async def seal_text(db: AsyncSession, msg: Message, text: str) -> None:
    """msg.id, conversation_id and sender_id must be set: they are the associated data."""
    key = await dek(db, msg.conversation_id)
    msg.key_version, msg.cipher = CURRENT_VERSION, msgcrypto.CIPHER
    msg.nonce, msg.body_ct = msgcrypto.encrypt(key, text.encode(), msgcrypto.message_aad(msg.conversation_id, msg.id, msg.sender_id))


def open_with(keys: dict[tuple[uuid.UUID, int], bytes], msg: Message) -> str:
    """'' for a purged message. Raises msgcrypto.DecryptError on tampering (never silently shows garbage)."""
    if msg.body_ct is None or msg.nonce is None:
        return ""
    aad = msgcrypto.message_aad(msg.conversation_id, msg.id, msg.sender_id)
    return msgcrypto.decrypt(keys[(msg.conversation_id, msg.key_version)], msg.nonce, msg.body_ct, aad).decode()


async def open_texts(db: AsyncSession, msgs: Iterable[Message]) -> dict[uuid.UUID, str]:
    msgs = list(msgs)
    keys = await deks(db, [(m.conversation_id, m.key_version) for m in msgs if m.body_ct is not None])
    return {m.id: open_with(keys, m) for m in msgs}


async def open_text(db: AsyncSession, msg: Message) -> str:
    return (await open_texts(db, [msg]))[msg.id]


def note_aad(conversation_id: uuid.UUID, note_id: uuid.UUID, author_id: uuid.UUID) -> bytes:
    """A message's associated data plus a note marker: a note never decrypts as a message, nor a message as a note."""
    return msgcrypto.message_aad(conversation_id, note_id, author_id) + b"|note"


async def seal_note(db: AsyncSession, note: SupportNote, text: str) -> None:
    """note.id, conversation_id and author_id must be set: they are the associated data."""
    key = await dek(db, note.conversation_id)
    note.key_version = CURRENT_VERSION
    note.nonce, note.body_ct = msgcrypto.encrypt(key, text.encode(), note_aad(note.conversation_id, note.id, note.author_id))


async def open_notes(db: AsyncSession, notes: Iterable[SupportNote]) -> dict[uuid.UUID, str]:
    notes = list(notes)
    keys = await deks(db, [(n.conversation_id, n.key_version) for n in notes])
    return {
        n.id: msgcrypto.decrypt(keys[(n.conversation_id, n.key_version)], n.nonce, n.body_ct, note_aad(n.conversation_id, n.id, n.author_id)).decode()
        for n in notes
    }


def _revision_aad(msg: Message, revision: int) -> bytes:
    return msgcrypto.message_aad(msg.conversation_id, msg.id, msg.sender_id) + b"|rev" + revision.to_bytes(4, "big")


async def keep_revision(db: AsyncSession, msg: Message, old_text: str, revision: int) -> None:
    key = await dek(db, msg.conversation_id)
    nonce, ct = msgcrypto.encrypt(key, old_text.encode(), _revision_aad(msg, revision))
    db.add(MessageRevision(message_id=msg.id, revision=revision, body_ct=ct, nonce=nonce, key_version=CURRENT_VERSION))


async def open_revisions(db: AsyncSession, msg: Message) -> list[tuple[int, str]]:
    rows = (await db.execute(select(MessageRevision).where(MessageRevision.message_id == msg.id).order_by(MessageRevision.revision))).scalars().all()
    if not rows:
        return []
    keys = await deks(db, [(msg.conversation_id, r.key_version) for r in rows])
    return [(r.revision, msgcrypto.decrypt(keys[(msg.conversation_id, r.key_version)], r.nonce, r.body_ct, _revision_aad(msg, r.revision)).decode()) for r in rows]


def seal_file(key: bytes, msg: Message, index: int, variant: str, data: bytes) -> bytes:
    return msgcrypto.seal(key, data, msgcrypto.attachment_aad(msg.conversation_id, msg.id, msg.sender_id, index, variant))  # type: ignore[arg-type]


def open_file(key: bytes, msg: Message, index: int, variant: str, blob: bytes) -> bytes:
    return msgcrypto.open_sealed(key, blob, msgcrypto.attachment_aad(msg.conversation_id, msg.id, msg.sender_id, index, variant))  # type: ignore[arg-type]
