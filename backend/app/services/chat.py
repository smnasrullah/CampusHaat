"""Chat rules: who is in a conversation, who may write, unread counts, attachments, blocking.

- Members only. A member added later (the courier of an order chat) sees nothing older than their joining.
- Users start `direct`, `listing` and `posting` chats. `order` and `contract` chats are created by the server.
- System messages are written here only and are final (see models/social.py).
- Blocking: a blocked pair cannot start a chat or write to each other, and sees no presence or typing. Exception: in an
  order or contract chat they can still write while that order / contract is running, so a block cannot strand a
  delivery or a job; use "report" there.
- Rate limit: CHAT_MESSAGES_PER_MINUTE per user, attachments also CHAT_ATTACHMENTS_PER_HOUR.

User actions commit here, before the HTTP answer, so the other side can read what it is told about. System messages
join the caller's transaction (order transitions).
"""
from __future__ import annotations

import logging
import uuid
from collections.abc import AsyncIterator, Iterable

from fastapi import UploadFile
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core import events, realtime
from app.core.config import get_settings
from app.core.errors import bad_request, forbidden, not_found
from app.core.images import read_image_upload, reencode
from app.core.ratelimit import check_limit
from app.core.storage import get_private_storage
from app.models import Contract, Conversation, ConversationMember, Listing, Message, Notification, Order, Posting, User, UserBlock
from app.models.base import utcnow
from app.models.enums import AccountStatus, ContractStatus, ConversationKind, ListingStatus, OrderStatus
from app.schemas.api import ConversationOut, MessageOut, ParticipantOut, StartConversationIn
from app.services import order_state, postings

log = logging.getLogger("campushaat")

STARTABLE = {ConversationKind.DIRECT, ConversationKind.LISTING, ConversationKind.POSTING}
TRANSACTIONAL = {ConversationKind.ORDER, ConversationKind.CONTRACT}
# from assignment on, the courier is part of the order chat (and stays, also after completion or refund)
COURIER_JOINS_AT = {
    OrderStatus.COURIER_ASSIGNED, OrderStatus.PICKED_UP_BY_COURIER, OrderStatus.OUT_FOR_DELIVERY,
    OrderStatus.DELIVERED, OrderStatus.COMPLETED, OrderStatus.DISPUTED, OrderStatus.REFUNDED,
}
_RUNNING_CONTRACT = {ContractStatus.ACTIVE, ContractStatus.DISPUTED}


# ------------------------------------------------------------------ members
async def get_member(db: AsyncSession, conv_id: uuid.UUID, user_id: uuid.UUID) -> ConversationMember:
    """Membership is the authorisation for everything in a conversation; unknown ids look the same as foreign ones."""
    m = (await db.execute(select(ConversationMember).where(ConversationMember.conversation_id == conv_id, ConversationMember.user_id == user_id))).scalar_one_or_none()
    if m is None:
        raise forbidden("not_a_member")
    return m


async def member_ids(db: AsyncSession, conv_id: uuid.UUID) -> list[uuid.UUID]:
    return list((await db.execute(select(ConversationMember.user_id).where(ConversationMember.conversation_id == conv_id))).scalars())


async def blocks_of(db: AsyncSession, user_id: uuid.UUID) -> tuple[set[uuid.UUID], set[uuid.UUID]]:
    """(people I blocked, people who blocked me)"""
    rows = (await db.execute(select(UserBlock.blocker_id, UserBlock.blocked_id).where(or_(UserBlock.blocker_id == user_id, UserBlock.blocked_id == user_id)))).all()
    return {b for a, b in rows if a == user_id}, {a for a, b in rows if b == user_id}


async def _running(db: AsyncSession, convs: Iterable[Conversation]) -> set[uuid.UUID]:
    """Ids of the order / contract conversations whose order or contract is still running."""
    orders = {c.context_id for c in convs if c.kind == ConversationKind.ORDER}
    contracts = {c.context_id for c in convs if c.kind == ConversationKind.CONTRACT}
    live: set = set()
    if orders:
        rows = (await db.execute(select(Order.id, Order.status).where(Order.id.in_(orders)))).all()
        live |= {i for i, s in rows if s not in order_state.TERMINAL}
    if contracts:
        rows = (await db.execute(select(Contract.id, Contract.status).where(Contract.id.in_(contracts)))).all()
        live |= {i for i, s in rows if s in _RUNNING_CONTRACT}
    return {c.id for c in convs if c.kind in TRANSACTIONAL and c.context_id in live}


# ------------------------------------------------------------ conversations
async def _find_exact(db: AsyncSession, kind: ConversationKind, context_id: uuid.UUID | None, members: set[uuid.UUID]) -> Conversation | None:
    """The conversation of this kind and context with exactly these members (one query)."""
    some_member = next(iter(members))
    mine = select(ConversationMember.conversation_id).where(ConversationMember.user_id == some_member)
    total = func.count(ConversationMember.id)
    matching = func.count(ConversationMember.id).filter(ConversationMember.user_id.in_(members))
    ids = (
        select(Conversation.id)
        .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
        .where(
            Conversation.id.in_(mine),
            Conversation.kind == kind,
            Conversation.context_id.is_(None) if context_id is None else Conversation.context_id == context_id,
        )
        .group_by(Conversation.id)
        .having(total == len(members), matching == len(members))
    )
    return (await db.execute(select(Conversation).where(Conversation.id.in_(ids)).order_by(Conversation.created_at).limit(1))).scalar_one_or_none()


async def _create(db: AsyncSession, kind: ConversationKind, context_id: uuid.UUID | None, members: Iterable[uuid.UUID]) -> Conversation:
    conv = Conversation(id=uuid.uuid4(), kind=kind, context_id=context_id)
    db.add(conv)
    await db.flush()
    db.add_all([ConversationMember(conversation_id=conv.id, user_id=u) for u in members])
    await db.flush()
    return conv


async def _by_context(db: AsyncSession, kind: ConversationKind, context_id: uuid.UUID) -> Conversation | None:
    stmt = select(Conversation).where(Conversation.kind == kind, Conversation.context_id == context_id).order_by(Conversation.created_at).limit(1)
    return (await db.execute(stmt)).scalar_one_or_none()


async def ensure_order_conversation(db: AsyncSession, order: Order) -> Conversation:
    """The one chat of an order: buyer and seller from the start, the courier once assigned."""
    wanted = [order.buyer_id, order.seller_id]
    if order.courier_id and order.status in COURIER_JOINS_AT:
        wanted.append(order.courier_id)
    conv = await _by_context(db, ConversationKind.ORDER, order.id)
    if conv is None:
        return await _create(db, ConversationKind.ORDER, order.id, dict.fromkeys(wanted))
    present = set(await member_ids(db, conv.id))
    now = utcnow()
    missing = [u for u in dict.fromkeys(wanted) if u not in present]
    if missing:
        db.add_all([ConversationMember(conversation_id=conv.id, user_id=u, visible_from=now) for u in missing])
        await db.flush()
    return conv


async def ensure_contract_conversation(db: AsyncSession, contract: Contract, title: str) -> Conversation:
    conv = await _by_context(db, ConversationKind.CONTRACT, contract.id)
    if conv is None:
        conv = await _create(db, ConversationKind.CONTRACT, contract.id, [contract.client_id, contract.freelancer_id])
        await system_message(db, conv, "contract.started", f"Contract started: {title}", title=title)
    return conv


async def start_conversation(db: AsyncSession, user: User, body: StartConversationIn) -> Conversation:
    if body.other_user_id == user.id:
        raise bad_request("cannot_chat_with_self")
    if body.kind not in STARTABLE or (body.kind == ConversationKind.DIRECT) != (body.context_id is None):
        raise bad_request("invalid_conversation")
    other = (await db.execute(select(User).where(User.id == body.other_user_id))).scalar_one_or_none()
    if other is None or other.status in (AccountStatus.BLOCKED, AccountStatus.CLOSED):
        raise not_found("user_not_found")
    pair = {user.id, other.id}
    if body.kind == ConversationKind.LISTING:
        listing = (await db.execute(select(Listing).where(Listing.id == body.context_id, Listing.status != ListingStatus.REMOVED))).scalar_one_or_none()
        if listing is None:
            raise not_found("listing_not_found")
        if listing.seller_id not in pair:
            raise bad_request("invalid_conversation")
    elif body.kind == ConversationKind.POSTING:
        posting = (await db.execute(select(Posting).where(Posting.id == body.context_id))).scalar_one_or_none()
        if posting is None or not postings.can_see(posting, user):
            raise not_found("posting_not_found")
        if posting.poster_id not in pair:
            raise bad_request("invalid_conversation")
    mine, theirs = await blocks_of(db, user.id)
    if other.id in mine | theirs:
        raise forbidden("chat_blocked")
    conv = await _find_exact(db, body.kind, body.context_id, pair) or await _create(db, body.kind, body.context_id, [user.id, other.id])
    if body.first_message and body.first_message.strip():
        await _check_rate(user.id)
        await _post(db, conv, Message(sender_id=user.id, body=body.first_message.strip()))
    await db.commit()
    return conv


# ----------------------------------------------------------------- messages
async def _post(db: AsyncSession, conv: Conversation, msg: Message) -> Message:
    """The only place messages are created: stamp, store, tell the members (after commit), notify them in-app."""
    msg.id = uuid.uuid4()
    msg.conversation_id = conv.id
    msg.created_at = utcnow()
    msg.attachments = msg.attachments or []
    msg.is_system = bool(msg.is_system)
    msg.system_params = msg.system_params or {}
    conv.last_message_at = msg.created_at
    db.add(msg)
    await db.flush()
    members = await member_ids(db, conv.id)
    events.queue(db, members, {"type": "message", "conversation_id": str(conv.id), "message": MessageOut.model_validate(msg).model_dump(mode="json")})
    if not msg.is_system:
        await _notify_new_message(db, conv.id, msg.sender_id, [u for u in members if u != msg.sender_id])
    return msg


async def _notify_new_message(db: AsyncSession, conv_id: uuid.UUID, sender_id: uuid.UUID, recipients: list[uuid.UUID]) -> None:
    """One unread "new message" notification per conversation, however many messages arrive. (Email and push are the
    digest in services/notifications.py.)"""
    if not recipients:
        return
    blockers = set((await db.execute(select(UserBlock.blocker_id).where(UserBlock.blocked_id == sender_id, UserBlock.blocker_id.in_(recipients)))).scalars())
    unread = (await db.execute(select(Notification).where(Notification.user_id.in_(recipients), Notification.type == "message", Notification.read_at.is_(None)))).scalars()
    existing = {n.user_id: n for n in unread if n.payload.get("conversation_id") == str(conv_id)}
    for uid in recipients:
        if uid in blockers:
            continue
        if uid in existing:
            existing[uid].created_at = utcnow()
        else:
            db.add(Notification(user_id=uid, type="message", payload={"conversation_id": str(conv_id)}))


async def system_message(db: AsyncSession, conv: Conversation, code: str, text: str, **params: object) -> Message:
    return await _post(db, conv, Message(sender_id=None, body=text, is_system=True, system_code=code, system_params={k: str(v) for k, v in params.items()}))


async def _check_rate(user_id: uuid.UUID) -> None:
    await check_limit("chat_message", user_id.hex, get_settings().chat_messages_per_minute, 60)


async def _writable(db: AsyncSession, conv_id: uuid.UUID, user: User) -> Conversation:
    await get_member(db, conv_id, user.id)
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one()
    mine, theirs = await blocks_of(db, user.id)
    if (mine | theirs) & set(await member_ids(db, conv_id)) and conv.id not in await _running(db, [conv]):
        raise forbidden("chat_blocked")
    return conv


async def send_text(db: AsyncSession, conv_id: uuid.UUID, user: User, body: str) -> Message:
    conv = await _writable(db, conv_id, user)
    if not body.strip():
        raise bad_request("empty_message")
    await _check_rate(user.id)
    msg = await _post(db, conv, Message(sender_id=user.id, body=body.strip()))
    await db.commit()
    return msg


async def send_attachment(db: AsyncSession, conv_id: uuid.UUID, user: User, upload: UploadFile, body: str) -> Message:
    """A photo, re-encoded like listing photos (EXIF/GPS dropped) but kept in private storage: members only."""
    await _writable(db, conv_id, user)  # reject outsiders before doing any image work
    await _check_rate(user.id)
    await check_limit("chat_attachment", user.id.hex, get_settings().chat_attachments_per_hour, 3600)
    data, _ = await read_image_upload(upload)
    encoded = await run_in_threadpool(reencode, data)
    conv = await _writable(db, conv_id, user)

    key = f"chat/{conv_id.hex}/{uuid.uuid4().hex}.webp"  # never derived from the uploaded name
    storage = get_private_storage()
    keys = [key, _thumb(key)]
    try:
        await storage.put(key, encoded.full, "image/webp")
        await storage.put(_thumb(key), encoded.thumb, "image/webp")
        msg = await _post(db, conv, Message(sender_id=user.id, body=body.strip(), attachments=[key]))
        await db.commit()
    except Exception:
        for k in keys:
            try:
                await storage.delete(k)
            except Exception:  # noqa: BLE001 - an orphan file must not hide the real error
                log.exception("could not delete stored file %s", k)
        raise
    return msg


def _thumb(key: str) -> str:
    return key.removesuffix(".webp") + "_t.webp"


async def attachment_stream(message: Message, index: int, thumb: bool) -> AsyncIterator[bytes]:
    """Caller has already checked who may see the message."""
    if not 0 <= index < len(message.attachments):
        raise not_found("file_not_found")
    key = message.attachments[index]
    try:
        return await get_private_storage().get_stream(_thumb(key) if thumb else key)
    except FileNotFoundError as e:
        raise not_found("file_not_found") from e


def _visible(member: ConversationMember):
    return [Message.created_at >= member.visible_from] if member.visible_from else []


async def visible_message(db: AsyncSession, conv_id: uuid.UUID, message_id: uuid.UUID, user_id: uuid.UUID) -> Message:
    member = await get_member(db, conv_id, user_id)
    msg = (await db.execute(select(Message).where(Message.id == message_id, Message.conversation_id == conv_id, *_visible(member)))).scalar_one_or_none()
    if msg is None:
        raise not_found("message_not_found")
    return msg


async def history(db: AsyncSession, conv_id: uuid.UUID, user: User, before: uuid.UUID | None, limit: int) -> list[Message]:
    """Newest `limit` messages, or the `limit` older than message `before`; returned oldest first. Opening the newest
    page marks the conversation read."""
    member = await get_member(db, conv_id, user.id)
    stmt = select(Message).where(Message.conversation_id == conv_id, *_visible(member))
    if before is not None:
        cursor = await visible_message(db, conv_id, before, user.id)
        stmt = stmt.where(or_(Message.created_at < cursor.created_at, and_(Message.created_at == cursor.created_at, Message.id < cursor.id)))
    rows = (await db.execute(stmt.order_by(Message.created_at.desc(), Message.id.desc()).limit(limit))).scalars().all()
    if before is None:
        await mark_read(db, member)
    return list(reversed(rows))


async def mark_read(db: AsyncSession, member: ConversationMember) -> None:
    member.last_read_at = utcnow()
    notes = (await db.execute(select(Notification).where(Notification.user_id == member.user_id, Notification.type == "message", Notification.read_at.is_(None)))).scalars()
    for n in notes:
        if n.payload.get("conversation_id") == str(member.conversation_id):
            n.read_at = utcnow()
    events.queue(db, [member.user_id], {"type": "read", "conversation_id": str(member.conversation_id)})  # my other tabs
    await db.commit()


async def unread_counts(db: AsyncSession, user_id: uuid.UUID, conv_ids: list[uuid.UUID] | None = None) -> dict[uuid.UUID, int]:
    M = ConversationMember
    stmt = (
        select(Message.conversation_id, func.count(Message.id))
        .join(M, M.conversation_id == Message.conversation_id)
        .where(
            M.user_id == user_id,
            or_(Message.sender_id.is_(None), Message.sender_id != user_id),
            or_(M.last_read_at.is_(None), Message.created_at > M.last_read_at),
            or_(M.visible_from.is_(None), Message.created_at >= M.visible_from),
        )
        .group_by(Message.conversation_id)
    )
    if conv_ids is not None:
        stmt = stmt.where(Message.conversation_id.in_(conv_ids))
    return dict((await db.execute(stmt)).all())


# --------------------------------------------------------------------- list
async def _context_labels(db: AsyncSession, convs: list[Conversation]) -> dict[uuid.UUID, str]:
    ids = {k: [c.context_id for c in convs if c.kind == k and c.context_id] for k in ConversationKind}
    labels: dict[uuid.UUID, str] = {}
    queries = {
        ConversationKind.LISTING: lambda i: select(Listing.id, Listing.title).where(Listing.id.in_(i)),
        ConversationKind.ORDER: lambda i: select(Order.id, Order.order_no).where(Order.id.in_(i)),
        ConversationKind.POSTING: lambda i: select(Posting.id, Posting.title).where(Posting.id.in_(i)),
        ConversationKind.CONTRACT: lambda i: select(Contract.id, Posting.title).join(Posting, Posting.id == Contract.posting_id).where(Contract.id.in_(i)),
    }
    for kind, query in queries.items():
        if ids[kind]:
            labels.update((await db.execute(query(ids[kind]))).all())
    return labels


async def list_conversations(db: AsyncSession, user: User, limit: int = 100) -> list[ConversationOut]:
    """A fixed number of queries, whatever the number of conversations."""
    M = ConversationMember
    convs = list(
        (
            await db.execute(
                select(Conversation)
                .join(M, M.conversation_id == Conversation.id)
                .where(M.user_id == user.id)
                .order_by(Conversation.last_message_at.desc().nullslast(), Conversation.created_at.desc())
                .limit(limit)
            )
        ).scalars()
    )
    if not convs:
        return []
    ids = [c.id for c in convs]
    others: dict[uuid.UUID, list[tuple[uuid.UUID, str]]] = {}
    rows = await db.execute(select(M.conversation_id, User.id, User.full_name).join(User, User.id == M.user_id).where(M.conversation_id.in_(ids), M.user_id != user.id).order_by(User.full_name))
    for conv_id, uid, name in rows.all():
        others.setdefault(conv_id, []).append((uid, name))
    unread = await unread_counts(db, user.id, ids)
    ranked = (
        select(Message.id, func.row_number().over(partition_by=Message.conversation_id, order_by=(Message.created_at.desc(), Message.id.desc())).label("n"))
        .join(M, and_(M.conversation_id == Message.conversation_id, M.user_id == user.id))
        .where(Message.conversation_id.in_(ids), or_(M.visible_from.is_(None), Message.created_at >= M.visible_from))
        .subquery()
    )
    last = {m.conversation_id: m for m in (await db.execute(select(Message).join(ranked, ranked.c.id == Message.id).where(ranked.c.n == 1))).scalars()}
    labels = await _context_labels(db, convs)
    mine, theirs = await blocks_of(db, user.id)
    running = await _running(db, convs)
    everyone = {str(u) for people in others.values() for u, _ in people if u not in mine | theirs}
    online = await realtime.get_broker().online(everyone)

    out = []
    for c in convs:
        people = others.get(c.id, [])
        blocked = bool({u for u, _ in people} & (mine | theirs))
        out.append(
            ConversationOut(
                id=c.id, kind=c.kind, context_id=c.context_id, last_message_at=c.last_message_at,
                title=", ".join(n for _, n in people) or None,
                context_label=labels.get(c.context_id) if c.context_id else None,
                unread=unread.get(c.id, 0),
                last_message=MessageOut.model_validate(last[c.id]) if c.id in last else None,
                participants=[ParticipantOut(id=u, name=n, online=str(u) in online, blocked_by_me=u in mine) for u, n in people],
                can_send=not blocked or c.id in running,
            )
        )
    return out


# ----------------------------------------------------------------- realtime
async def presence_audience(db: AsyncSession, user_id: uuid.UUID) -> list[uuid.UUID]:
    """Who may learn that I am online: people I share a conversation with, minus blocked pairs."""
    M = ConversationMember
    mine = select(M.conversation_id).where(M.user_id == user_id)
    partners = set((await db.execute(select(M.user_id).where(M.conversation_id.in_(mine), M.user_id != user_id).distinct())).scalars())
    a, b = await blocks_of(db, user_id)
    return list(partners - a - b)


async def typing_audience(db: AsyncSession, conv_id: uuid.UUID, user_id: uuid.UUID) -> list[uuid.UUID]:
    """Empty if the user is not a member."""
    members = set(await member_ids(db, conv_id))
    if user_id not in members:
        return []
    a, b = await blocks_of(db, user_id)
    return list(members - a - b - {user_id})


# ------------------------------------------------------------- block/report
async def block(db: AsyncSession, user: User, other_id: uuid.UUID) -> None:
    if other_id == user.id:
        raise bad_request("cannot_block_self")
    if (await db.execute(select(User.id).where(User.id == other_id))).first() is None:
        raise not_found("user_not_found")
    if (await db.execute(select(UserBlock.id).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == other_id))).first() is None:
        db.add(UserBlock(blocker_id=user.id, blocked_id=other_id))


async def unblock(db: AsyncSession, user: User, other_id: uuid.UUID) -> None:
    row = (await db.execute(select(UserBlock).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == other_id))).scalar_one_or_none()
    if row:
        await db.delete(row)


async def my_blocks(db: AsyncSession, user: User) -> list[tuple[uuid.UUID, str]]:
    stmt = select(User.id, User.full_name).join(UserBlock, UserBlock.blocked_id == User.id).where(UserBlock.blocker_id == user.id).order_by(User.full_name)
    return [tuple(r) for r in (await db.execute(stmt)).all()]


async def check_reportable_message(db: AsyncSession, message_id: uuid.UUID, user: User) -> None:
    """Only a message the reporter can actually see may be reported."""
    msg = (await db.execute(select(Message).where(Message.id == message_id))).scalar_one_or_none()
    if msg is None:
        raise not_found("message_not_found")
    await visible_message(db, msg.conversation_id, message_id, user.id)
