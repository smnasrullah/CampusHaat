"""Chat over HTTP: conversations, messages, attachments, blocks. Live events: routers/realtime.py.
Rules and authorisation (membership) live in services/chat.py."""
import uuid

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.responses import StreamingResponse

from app.core.deps import DB, CurrentUser
from app.schemas.api import BlockedUserOut, BlockUserIn, ConversationOut, MessageIn, MessageOut, StartConversationIn, UnreadOut
from app.services import chat

router = APIRouter(tags=["chat"])


@router.post("/conversations", response_model=ConversationOut, status_code=201)
async def start_conversation(body: StartConversationIn, db: DB, user: CurrentUser):
    return await chat.start_conversation(db, user, body)


@router.get("/conversations", response_model=list[ConversationOut])
async def my_conversations(db: DB, user: CurrentUser):
    return await chat.list_conversations(db, user)


@router.get("/conversations/unread", response_model=UnreadOut)
async def unread(db: DB, user: CurrentUser):
    counts = await chat.unread_counts(db, user.id)
    return UnreadOut(messages=sum(counts.values()), conversations=len(counts))


@router.get("/conversations/{conv_id}/messages", response_model=list[MessageOut])
async def get_messages(conv_id: uuid.UUID, db: DB, user: CurrentUser, before: uuid.UUID | None = None, limit: int = Query(default=50, ge=1, le=100)):
    return await chat.history(db, conv_id, user, before, limit)


@router.post("/conversations/{conv_id}/messages", response_model=MessageOut, status_code=201)
async def send_message(conv_id: uuid.UUID, body: MessageIn, db: DB, user: CurrentUser):
    return await chat.send_text(db, conv_id, user, body.body)


@router.post("/conversations/{conv_id}/attachments", response_model=MessageOut, status_code=201)
async def send_attachment(conv_id: uuid.UUID, db: DB, user: CurrentUser, file: UploadFile = File(...), body: str = Form(default="", max_length=4000)):
    return await chat.send_attachment(db, conv_id, user, file, body)


@router.get("/conversations/{conv_id}/messages/{message_id}/attachments/{index}")
async def get_attachment(conv_id: uuid.UUID, message_id: uuid.UUID, index: int, db: DB, user: CurrentUser, thumb: bool = False):
    message = await chat.visible_message(db, conv_id, message_id, user.id)
    stream = await chat.attachment_stream(message, index, thumb)
    return StreamingResponse(stream, media_type="image/webp", headers={"Cache-Control": "private, no-store"})


@router.post("/conversations/{conv_id}/read", status_code=204)
async def read_conversation(conv_id: uuid.UUID, db: DB, user: CurrentUser):
    await chat.mark_read(db, await chat.get_member(db, conv_id, user.id))


@router.get("/blocks", response_model=list[BlockedUserOut])
async def blocks(db: DB, user: CurrentUser):
    return [BlockedUserOut(user_id=i, name=n) for i, n in await chat.my_blocks(db, user)]


@router.post("/blocks", status_code=204)
async def block_user(body: BlockUserIn, db: DB, user: CurrentUser):
    await chat.block(db, user, body.user_id)
    await db.commit()


@router.delete("/blocks/{user_id}", status_code=204)
async def unblock_user(user_id: uuid.UUID, db: DB, user: CurrentUser):
    await chat.unblock(db, user, user_id)  # only ever touches the caller's own block
    await db.commit()
