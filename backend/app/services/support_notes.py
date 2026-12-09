"""Internal notes on support chats: what one admin leaves for the next ("asked finance, wait a day"). Sealed with the
conversation's key through services/chat_keys.py; the account never sees them, and they are never logged."""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SupportNote, User
from app.schemas.api import SupportNoteOut
from app.services import chat, chat_keys


async def add(db: AsyncSession, admin: User, conv_id: uuid.UUID, text: str) -> SupportNoteOut:
    conv = await chat._support(db, conv_id)  # 404 unless it is a support chat
    note = SupportNote(id=uuid.uuid4(), conversation_id=conv.id, author_id=admin.id)
    await chat_keys.seal_note(db, note, text)
    db.add(note)
    await db.flush()
    return (await _out(db, admin, [note]))[0]


async def listing(db: AsyncSession, admin: User, conv_id: uuid.UUID) -> list[SupportNoteOut]:
    conv = await chat._support(db, conv_id)
    notes = (await db.execute(select(SupportNote).where(SupportNote.conversation_id == conv.id).order_by(SupportNote.created_at, SupportNote.id))).scalars().all()
    return await _out(db, admin, list(notes))


async def _out(db: AsyncSession, admin: User, notes: list[SupportNote]) -> list[SupportNoteOut]:
    texts = await chat_keys.open_notes(db, notes)
    names = await chat.display_names(db, {n.author_id for n in notes}, viewer=admin)
    return [
        SupportNoteOut(id=n.id, author_id=n.author_id, author_name=names.get(n.author_id, ("-",))[0], body=texts[n.id], created_at=n.created_at)
        for n in notes
    ]
