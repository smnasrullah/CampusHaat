"""Chat over HTTP: conversations, messages, attachments, requests, receipts, mute, blocks, people search, support,
chat privacy settings and WebSocket tickets. Live events: routers/realtime.py.
Rules and authorisation (membership) live in services/chat.py; the routes are HTTP only."""
import uuid

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response

from app.core import wsticket
from app.core.config import get_settings
from app.core.deps import DB, CurrentUser, audit
from app.core.ratelimit import RateLimit
from app.models.enums import AccountType
from app.schemas.api import (
    CLIENT_MSG_ID,
    BlockedUserOut,
    BlockUserIn,
    ChatSettingsIn,
    ChatSettingsIO,
    ConversationOut,
    MessageEditIn,
    MessageIn,
    MessageOut,
    MuteIn,
    PersonOut,
    MessageReceiptOut,
    ReceiptIn,
    StartConversationIn,
    SupportReportIn,
    SupportReportOut,
    UnreadOut,
    WsTicketOut,
)
from app.services import chat, support_reports

router = APIRouter(tags=["chat"])


@router.post("/conversations", response_model=ConversationOut, status_code=201)
async def start_conversation(body: StartConversationIn, db: DB, user: CurrentUser):
    conv = await chat.start_conversation(db, user, body)
    return await chat.one_conversation(db, conv.id, user)


@router.get("/conversations", response_model=list[ConversationOut])
async def my_conversations(db: DB, user: CurrentUser, box: str = Query(default="chats", pattern="^(chats|requests)$"), q: str | None = Query(default=None, max_length=80)):
    return await chat.list_conversations(db, user, box=box, q=q)


@router.get("/conversations/unread", response_model=UnreadOut)
async def unread(db: DB, user: CurrentUser):
    counts = await chat.unread_counts(db, user.id)
    requests = await chat.unread_counts(db, user.id, requests=True)
    return UnreadOut(messages=sum(counts.values()), conversations=len(counts), requests=len(requests))


@router.get("/conversations/{conv_id}", response_model=ConversationOut)
async def one_conversation(conv_id: uuid.UUID, db: DB, user: CurrentUser):
    return await chat.one_conversation(db, conv_id, user)


@router.get("/conversations/{conv_id}/messages", response_model=list[MessageOut])
async def get_messages(
    conv_id: uuid.UUID, db: DB, user: CurrentUser, before: uuid.UUID | None = None, before_seq: int | None = Query(default=None, ge=1),
    after_seq: int | None = Query(default=None, ge=0), limit: int = Query(default=50, ge=1, le=100),
):
    return await chat.history(db, conv_id, user, before, limit, before_seq=before_seq, after_seq=after_seq)


@router.post("/conversations/{conv_id}/messages", response_model=MessageOut, status_code=201)
async def send_message(conv_id: uuid.UUID, body: MessageIn, db: DB, user: CurrentUser):
    return await chat.send_text(db, conv_id, user, body.body, body.client_msg_id, body.reply_to_id)


@router.patch("/conversations/{conv_id}/messages/{message_id}", response_model=MessageOut)
async def edit_message(conv_id: uuid.UUID, message_id: uuid.UUID, body: MessageEditIn, db: DB, user: CurrentUser):
    return await chat.edit_message(db, conv_id, message_id, user, body.body)


@router.delete("/conversations/{conv_id}/messages/{message_id}", status_code=204)
async def delete_message(conv_id: uuid.UUID, message_id: uuid.UUID, db: DB, user: CurrentUser):
    await chat.delete_message(db, conv_id, message_id, user)


@router.post("/conversations/{conv_id}/attachments", response_model=MessageOut, status_code=201)
async def send_attachment(
    conv_id: uuid.UUID, db: DB, user: CurrentUser, file: UploadFile = File(...), body: str = Form(default="", max_length=2000),
    client_msg_id: str | None = Form(default=None, pattern=CLIENT_MSG_ID), reply_to_id: uuid.UUID | None = Form(default=None),
):
    return await chat.send_attachment(db, conv_id, user, file, body, client_msg_id, reply_to_id)


@router.get("/conversations/{conv_id}/messages/{message_id}/attachments/{index}")
async def get_attachment(conv_id: uuid.UUID, message_id: uuid.UUID, index: int, db: DB, user: CurrentUser, thumb: bool = False):
    message = await chat.visible_message(db, conv_id, message_id, user.id)
    data = await chat.attachment_bytes(db, message, index, thumb)
    return Response(data, media_type="image/webp", headers={"Cache-Control": "private, no-store"})


@router.post("/conversations/{conv_id}/read", status_code=204)
async def read_conversation(conv_id: uuid.UUID, db: DB, user: CurrentUser, body: ReceiptIn | None = None):
    await chat.mark_read(db, await chat.get_member(db, conv_id, user.id), body.seq if body else None, user)


@router.get("/conversations/{conv_id}/messages/{message_id}/receipt", response_model=MessageReceiptOut, dependencies=[Depends(RateLimit(120, 60, scope="chat_receipt"))])
async def message_receipt(conv_id: uuid.UUID, message_id: uuid.UUID, db: DB, user: CurrentUser):
    """When my message was delivered and seen ("Seen 14:32"). Members only; only the sender's own message."""
    return await chat.receipt(db, user, conv_id, message_id)


@router.post("/conversations/{conv_id}/delivered", status_code=204)
async def delivered(conv_id: uuid.UUID, body: ReceiptIn, db: DB, user: CurrentUser):
    await chat.mark_delivered(db, await chat.get_member(db, conv_id, user.id), body.seq)


@router.put("/conversations/{conv_id}/mute", status_code=204)
async def mute(conv_id: uuid.UUID, body: MuteIn, db: DB, user: CurrentUser):
    await chat.set_mute(db, await chat.get_member(db, conv_id, user.id), body.hours)


@router.post("/conversations/{conv_id}/request/accept", status_code=204)
async def accept_request(conv_id: uuid.UUID, db: DB, user: CurrentUser):
    await chat.accept_request(db, conv_id, user)


@router.post("/conversations/{conv_id}/request/decline", status_code=204)
async def decline_request(conv_id: uuid.UUID, db: DB, user: CurrentUser):
    await chat.decline_request(db, conv_id, user)


@router.post("/support/conversation", response_model=ConversationOut)
async def support_conversation(db: DB, user: CurrentUser):
    """The caller's chat with the admin team (opened on first use)."""
    conv = await chat.support_conversation(db, user)
    return await chat.one_conversation(db, conv.id, user)


@router.post("/support/reports", response_model=SupportReportOut, status_code=201)
async def report_to_admin(body: SupportReportIn, db: DB, user: CurrentUser, request: Request):
    """The footer's "Report to admin": a message in the caller's support chat plus a queue row for the admins."""
    report = await support_reports.create(db, user, body.category, body.text, body.screenshot_url, body.client_msg_id)
    await audit(db, "support.report", user, "support_report", report.id, request, category=report.category.value)
    await db.commit()
    return report


@router.get("/people", response_model=list[PersonOut])
async def people(
    db: DB, user: CurrentUser, q: str = Query(min_length=2, max_length=60), type: AccountType | None = None, institution_id: uuid.UUID | None = None,  # noqa: A002
):
    return await chat.search_people(db, user, q, type, institution_id)


def _settings(user) -> ChatSettingsIO:
    return ChatSettingsIO(read_receipts=user.chat_read_receipts, show_online=user.chat_show_online, show_typing=user.chat_show_typing, show_last_seen=user.chat_show_last_seen)


@router.get("/me/chat-settings", response_model=ChatSettingsIO)
async def get_chat_settings(user: CurrentUser):
    return _settings(user)


@router.put("/me/chat-settings", response_model=ChatSettingsIO, dependencies=[Depends(RateLimit(30, 60, scope="chat_settings"))])
async def put_chat_settings(body: ChatSettingsIn, db: DB, user: CurrentUser):
    await chat.set_privacy(db, user, **body.model_dump(exclude_none=True))
    return _settings(user)


@router.post("/ws/ticket", response_model=WsTicketOut)
async def ws_ticket(request: Request, user: CurrentUser):
    """A single-use ticket for the WebSocket's first frame (the access token never travels over the socket)."""
    ticket = await wsticket.issue(user.id, request.state.session_id)
    return WsTicketOut(ticket=ticket, expires_in=get_settings().ws_ticket_seconds)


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
