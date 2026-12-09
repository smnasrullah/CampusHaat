"""Chat rules: who is in a conversation, who may write, message requests, support, ticks, edits, attachments, blocking.

- Members only. A member added later (the courier of an order chat) sees nothing older than their joining.
- Bodies and attachments are encrypted at rest (services/chat_keys.py, core/msgcrypto.py). Nothing here logs text.
- Anyone may message anyone, except:
  * a `direct` chat between strangers is a MESSAGE REQUEST: the requester may send CHAT_REQUEST_MAX_MESSAGES (no links)
    until the other side accepts (or replies). Declined: the requester is not told and may ask again after
    CHAT_REQUEST_COOLDOWN_DAYS. People "know" each other once they share any chat that is not a request.
    Listing / posting chats are no request (the seller or poster invited contact), nor are order, contract and support
    chats, nor anything an admin starts.
  * delivery accounts chat with users / shops only while they share a running order (their area data stays admin-only).
  * nobody starts a direct chat with an admin: `support` is the way to the admin team (one chat per account; admins are
    never members, they answer as "CampusHaat Admin").
- Users start `direct`, `listing` and `posting` chats. `order` and `contract` chats are created by the server.
- System messages are written here only and are final (see models/social.py).
- Blocking: a blocked pair cannot start a chat or write to each other, and sees no presence or typing. Exception: in an
  order or contract chat they can still write while that order / contract is running, so a block cannot strand a
  delivery or a job; use "report" there.
- A chat with a blocked, suspended or closed account is read-only.
- Limits: CHAT_MESSAGES_PER_MINUTE per account (attachments also CHAT_ATTACHMENTS_PER_HOUR), CHAT_REQUESTS_PER_DAY,
  CHAT_MAX_LENGTH, CHAT_MAX_LINKS, and the same long text / text with a link more than CHAT_DUPLICATE_PER_10MIN times.
- Order: every message gets the next `seq` of its conversation (one UPDATE ... RETURNING). `client_msg_id` makes a
  retried send return the first message instead of a copy.

User actions commit here, before the HTTP answer, so the other side can read what it is told about. System messages
join the caller's transaction (order transitions).
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import re
import uuid
from collections.abc import Awaitable, Callable, Iterable
from datetime import datetime, timedelta

from fastapi import UploadFile
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value
from starlette.concurrency import run_in_threadpool

from app.core import events, realtime
from app.core.config import get_settings
from app.core.errors import bad_request, conflict, forbidden, not_found, too_many
from app.core.images import read_image_upload, reencode
from app.core.kv import get_kv
from app.core.ratelimit import check_limit
from app.core.storage import get_private_storage, media_url
from app.models import (
    ChatReceiptMark,
    Contract,
    Conversation,
    ConversationMember,
    Institution,
    Listing,
    Message,
    MessageRevision,
    Notification,
    Order,
    Posting,
    Profile,
    Report,
    ReportMessage,
    Shop,
    User,
    UserBlock,
)
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType, ContractStatus, ConversationKind, ListingStatus, OrderStatus, ReportStatus, RequestState
from app.schemas.api import ConversationOut, MessageOut, ParticipantOut, PersonOut, QuoteOut, StartConversationIn, SupportConversationOut
from app.services import chat_keys, notification_targets, order_state, postings
from app.services.visibility import SELLER_MAY_SELL

log = logging.getLogger("campushaat")

ADMIN_NAME = "CampusHaat Admin"  # how admins appear to everybody else (the UI translates it by account_type)
STARTABLE = {ConversationKind.DIRECT, ConversationKind.LISTING, ConversationKind.POSTING}
TRANSACTIONAL = {ConversationKind.ORDER, ConversationKind.CONTRACT}
# from assignment on, the courier is part of the order chat (and stays, also after completion or refund)
COURIER_JOINS_AT = {
    OrderStatus.COURIER_ASSIGNED, OrderStatus.PICKED_UP_BY_COURIER, OrderStatus.OUT_FOR_DELIVERY,
    OrderStatus.DELIVERED, OrderStatus.COMPLETED, OrderStatus.DISPUTED, OrderStatus.REFUNDED,
}
_RUNNING_CONTRACT = {ContractStatus.ACTIVE, ContractStatus.DISPUTED}
_GONE = {AccountStatus.BLOCKED, AccountStatus.CLOSED, AccountStatus.SUSPENDED, AccountStatus.DEACTIVATED}  # their chats become read-only
_KNOWN = (RequestState.NONE, RequestState.ACCEPTED)
QUOTE_CHARS = 200
LINK = re.compile(r"(?:https?://|www\.)\S+|\b[\w-]+\.(?:com|net|org|info|xyz|io|me|ly|link|bd|top|site|online|shop|app|click)\b", re.I)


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
    convs = list(convs)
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


async def display_names(db: AsyncSession, ids: Iterable[uuid.UUID], viewer: User | None = None) -> dict[uuid.UUID, tuple[str, AccountType]]:
    """What other people see: a shop's name for shop accounts, "CampusHaat Admin" for admins (except to admins)."""
    ids = set(ids)
    if not ids:
        return {}
    rows = await db.execute(select(User.id, User.full_name, User.account_type, Shop.name).outerjoin(Shop, Shop.owner_id == User.id).where(User.id.in_(ids)))
    out = {}
    for uid, full, kind, shop in rows.all():
        if kind == AccountType.ADMIN and not (viewer and viewer.is_admin):
            name = ADMIN_NAME
        else:
            name = shop if kind == AccountType.SHOP and shop else full
        out[uid] = (name, kind)
    return out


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


async def _create(
    db: AsyncSession, kind: ConversationKind, context_id: uuid.UUID | None, members: Iterable[uuid.UUID], *,
    created_by: uuid.UUID | None = None, request: bool = False,
) -> Conversation:
    conv = Conversation(
        id=uuid.uuid4(), kind=kind, context_id=context_id, created_by=created_by, last_seq=0,
        request_state=RequestState.PENDING if request else RequestState.NONE, requested_by=created_by if request else None,
    )
    db.add(conv)
    await db.flush()
    db.add_all([ConversationMember(conversation_id=conv.id, user_id=u) for u in members])
    await chat_keys.create_key(db, conv.id)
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
        db.add_all([ConversationMember(conversation_id=conv.id, user_id=u, visible_from=now, last_read_seq=conv.last_seq, last_delivered_seq=conv.last_seq) for u in missing])
        await db.flush()
    return conv


async def ensure_contract_conversation(db: AsyncSession, contract: Contract, title: str) -> Conversation:
    conv = await _by_context(db, ConversationKind.CONTRACT, contract.id)
    if conv is None:
        conv = await _create(db, ConversationKind.CONTRACT, contract.id, [contract.client_id, contract.freelancer_id])
        await system_message(db, conv, "contract.started", f"Contract started: {title}", title=title)
    return conv


async def _knows(db: AsyncSession, a: uuid.UUID, b: uuid.UUID) -> bool:
    """They share a chat that is not a (pending / declined) request."""
    M1, M2 = ConversationMember, ConversationMember.__table__.alias("m2")
    stmt = (
        select(Conversation.id)
        .join(M1, M1.conversation_id == Conversation.id)
        .join(M2, M2.c.conversation_id == Conversation.id)
        .where(M1.user_id == a, M2.c.user_id == b, Conversation.request_state.in_(_KNOWN))
        .limit(1)
    )
    return (await db.execute(stmt)).first() is not None


async def _share_running_order(db: AsyncSession, a: uuid.UUID, b: uuid.UUID) -> bool:
    parties = (Order.buyer_id, Order.seller_id, Order.courier_id)
    stmt = select(Order.id).where(or_(*(p == a for p in parties)), or_(*(p == b for p in parties)), Order.status.notin_(order_state.TERMINAL)).limit(1)
    return (await db.execute(stmt)).first() is not None


async def start_conversation(db: AsyncSession, user: User, body: StartConversationIn) -> Conversation:
    if body.other_user_id == user.id:
        raise bad_request("cannot_chat_with_self")
    if body.kind not in STARTABLE or (body.kind == ConversationKind.DIRECT) != (body.context_id is None):
        raise bad_request("invalid_conversation")
    other = (await db.execute(select(User).where(User.id == body.other_user_id))).scalar_one_or_none()
    if other is None or other.status in _GONE or other.status == AccountStatus.PENDING_VERIFY:
        raise not_found("user_not_found")
    if other.is_admin and not user.is_admin:
        raise bad_request("use_support")  # the admin team is reached through the support chat
    couriers = {u.account_type for u in (user, other)} & {AccountType.DELIVERY}
    if couriers and not user.is_admin and not await _share_running_order(db, user.id, other.id):
        raise not_found("user_not_found")  # couriers are not findable outside their orders
    pair = {user.id, other.id}
    if body.kind == ConversationKind.LISTING:
        listing = (await db.execute(select(Listing).where(Listing.id == body.context_id, Listing.status.in_([ListingStatus.ACTIVE, ListingStatus.SOLD]), SELLER_MAY_SELL))).scalar_one_or_none()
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
    conv = await _find_exact(db, body.kind, body.context_id, pair)
    if conv is None:
        request = body.kind == ConversationKind.DIRECT and not user.is_admin and not couriers and not await _knows(db, user.id, other.id)
        if request:
            await check_limit("chat_request", user.id.hex, get_settings().chat_requests_per_day, 86400)
        conv = await _create(db, body.kind, body.context_id, [user.id, other.id], created_by=user.id, request=request)
    if body.first_message and body.first_message.strip():
        await _send(db, conv, user, body.first_message, body.client_msg_id, None)
    await db.commit()
    return conv


# ------------------------------------------------------------------ support
async def support_conversation(db: AsyncSession, user: User) -> Conversation:
    """The account's one chat with the admin team (created on first use)."""
    if user.is_admin:
        raise bad_request("invalid_conversation")
    conv = await _by_context(db, ConversationKind.SUPPORT, user.id)
    if conv is None:
        conv = await _create(db, ConversationKind.SUPPORT, user.id, [user.id], created_by=user.id)
        await db.commit()
    return conv


async def _support(db: AsyncSession, conv_id: uuid.UUID) -> Conversation:
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id, Conversation.kind == ConversationKind.SUPPORT))).scalar_one_or_none()
    if conv is None:
        raise not_found("conversation_not_found")
    return conv


async def admin_support_inbox(db: AsyncSession, limit: int = 200) -> list[SupportConversationOut]:
    convs = list((await db.execute(
        select(Conversation).where(Conversation.kind == ConversationKind.SUPPORT, Conversation.last_seq > 0)
        .order_by(Conversation.last_message_at.desc().nullslast()).limit(limit)
    )).scalars())
    names = await display_names(db, [c.context_id for c in convs if c.context_id])
    last_from = dict((await db.execute(
        select(Message.conversation_id, Message.sent_as_admin).where(Message.conversation_id.in_([c.id for c in convs]), Message.seq == select(Conversation.last_seq).where(Conversation.id == Message.conversation_id).scalar_subquery())
    )).all()) if convs else {}
    return [
        SupportConversationOut(
            id=c.id, account_id=c.context_id, account_name=names.get(c.context_id, ("—", AccountType.USER))[0],
            account_type=names.get(c.context_id, ("—", AccountType.USER))[1], last_message_at=c.last_message_at, waiting=not last_from.get(c.id, True),
        )
        for c in convs
    ]


async def admin_support_history(db: AsyncSession, conv_id: uuid.UUID, admin: User, before_seq: int | None, limit: int) -> list[MessageOut]:
    conv = await _support(db, conv_id)
    stmt = select(Message).where(Message.conversation_id == conv.id)
    if before_seq is not None:
        stmt = stmt.where(Message.seq < before_seq)
    rows = list(reversed((await db.execute(stmt.order_by(Message.seq.desc()).limit(limit))).scalars().all()))
    return await render(db, rows, admin)


async def admin_support_reply(db: AsyncSession, conv_id: uuid.UUID, admin: User, text: str, client_msg_id: str | None, reply_to_id: uuid.UUID | None) -> MessageOut:
    conv = await _support(db, conv_id)
    msg = await _send(db, conv, admin, text, client_msg_id, reply_to_id, as_admin=True)
    await db.commit()
    return (await render(db, [msg], admin))[0]


# ----------------------------------------------------------------- messages
async def _next_seq(db: AsyncSession, conv: Conversation, now) -> int:
    seq = (await db.execute(
        update(Conversation).where(Conversation.id == conv.id).values(last_seq=Conversation.last_seq + 1, last_message_at=now)
        .returning(Conversation.last_seq).execution_options(synchronize_session=False)
    )).scalar_one()
    set_committed_value(conv, "last_seq", seq)
    set_committed_value(conv, "last_message_at", now)
    return seq


async def _post(db: AsyncSession, conv: Conversation, msg: Message, text: str) -> Message:
    """The only place messages are created: number, encrypt, store, tell the members (after commit), notify them."""
    msg.id = msg.id or uuid.uuid4()
    msg.conversation_id = conv.id
    msg.created_at = utcnow()
    msg.attachments = msg.attachments or []
    msg.is_system = bool(msg.is_system)
    msg.sent_as_admin = bool(msg.sent_as_admin)
    msg.system_params = msg.system_params or {}
    msg.seq = await _next_seq(db, conv, msg.created_at)
    await chat_keys.seal_text(db, msg, text)
    db.add(msg)
    await db.flush()
    members = await member_ids(db, conv.id)
    out = (await render(db, [msg], None, texts={msg.id: text}))[0]
    events.queue(db, members, {"type": "message", "conversation_id": str(conv.id), "message": out.model_dump(mode="json")})
    if conv.kind == ConversationKind.SUPPORT and not msg.sent_as_admin:
        events.queue(db, await _admin_ids(db), {"type": "support", "conversation_id": str(conv.id)})  # no text: admins refetch
    if not msg.is_system:
        await _notify_new_message(db, conv, msg.sender_id, [u for u in members if u != msg.sender_id])
    return msg


async def _admin_ids(db: AsyncSession) -> list[uuid.UUID]:
    return list((await db.execute(select(User.id).where(User.account_type == AccountType.ADMIN, User.status == AccountStatus.ACTIVE))).scalars())


async def _notify_new_message(db: AsyncSession, conv: Conversation, sender_id: uuid.UUID | None, recipients: list[uuid.UUID]) -> None:
    """One unread "new message" notification per conversation, however many messages arrive (a pending request:
    "message_request"). Muted members and people who blocked the sender get none. (Email and push are the digest in
    services/notifications.py.)"""
    if not recipients:
        return
    now = utcnow()
    muted = set((await db.execute(select(ConversationMember.user_id).where(
        ConversationMember.conversation_id == conv.id, ConversationMember.user_id.in_(recipients), ConversationMember.muted_until > now,
    ))).scalars())
    blockers = set((await db.execute(select(UserBlock.blocker_id).where(UserBlock.blocked_id == sender_id, UserBlock.blocker_id.in_(recipients)))).scalars()) if sender_id else set()
    kind = "message_request" if conv.request_state == RequestState.PENDING else "message"
    unread = (await db.execute(select(Notification).where(Notification.user_id.in_(recipients), Notification.type == kind, Notification.read_at.is_(None)))).scalars()
    existing = {n.user_id: n for n in unread if n.payload.get("conversation_id") == str(conv.id)}
    for uid in recipients:
        if uid in blockers or uid in muted:
            continue
        if uid in existing:
            existing[uid].created_at = now
        else:
            db.add(notification_targets.build(uid, kind, {"conversation_id": str(conv.id)}, ("conversation", conv.id)))


async def system_message(db: AsyncSession, conv: Conversation, code: str, text: str, **params: object) -> Message:
    return await _post(db, conv, Message(sender_id=None, is_system=True, system_code=code, system_params={k: str(v) for k, v in params.items()}), text)


async def _check_rate(user_id: uuid.UUID) -> None:
    await check_limit("chat_message", user_id.hex, get_settings().chat_messages_per_minute, 60)


def _dup_key(user_id: uuid.UUID, text: str) -> str:
    norm = " ".join(text.lower().split())
    return hmac.new(get_settings().hmac_key.encode(), f"chatdup:{user_id.hex}:{norm}".encode(), hashlib.sha256).hexdigest()


async def _check_text(user: User, text: str, *, pending: bool) -> str:
    """Length, links and repeated text. Only a keyed hash of the text is kept (10 minutes), never the text."""
    s = get_settings()
    text = text.strip()
    if len(text) > s.chat_max_length:
        raise bad_request("message_too_long")
    links = len(LINK.findall(text))
    if links and pending:
        raise bad_request("links_after_accept")
    if links > s.chat_max_links:
        raise bad_request("too_many_links")
    if links or len(text) >= 20:
        if await get_kv().incr(f"chatdup:{_dup_key(user.id, text)}", 600) > s.chat_duplicate_per_10min:
            raise too_many("spam_suspected", retry_after=600)
    return text


async def _writable(db: AsyncSession, conv_id: uuid.UUID, user: User) -> Conversation:
    await get_member(db, conv_id, user.id)
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one()
    return await _check_writable(db, conv, user)


async def _check_writable(db: AsyncSession, conv: Conversation, user: User) -> Conversation:
    others = [u for u in await member_ids(db, conv.id) if u != user.id]
    if others and (await db.execute(select(User.id).where(User.id.in_(others), User.status.in_(_GONE)).limit(1))).first():
        raise forbidden("chat_read_only")
    mine, theirs = await blocks_of(db, user.id)
    if (mine | theirs) & set(others) and conv.id not in await _running(db, [conv]):
        raise forbidden("chat_blocked")
    return conv


async def _request_gate(db: AsyncSession, conv: Conversation, user: User) -> bool:
    """Apply the message-request rules before `user` writes. True if the chat is (still) a pending request."""
    s, now = get_settings(), utcnow()
    if conv.request_state in _KNOWN:
        return False
    if conv.requested_by != user.id:  # the recipient answers: that accepts the request
        conv.request_state, conv.request_decided_at = RequestState.ACCEPTED, now
        return False
    if conv.request_state == RequestState.DECLINED:
        if conv.request_decided_at and now - conv.request_decided_at >= timedelta(days=s.chat_request_cooldown_days):
            conv.request_state = RequestState.PENDING  # asks again; earlier messages do not count
        else:
            raise forbidden("request_pending")  # the requester is never told about the decline
    since = [Message.created_at > conv.request_decided_at] if conv.request_decided_at else []
    sent = (await db.execute(select(func.count(Message.id)).where(Message.conversation_id == conv.id, Message.sender_id == user.id, *since))).scalar_one()
    if sent >= s.chat_request_max_messages:
        raise forbidden("request_pending")
    return True


async def _existing(db: AsyncSession, user: User, client_msg_id: str | None, conv: Conversation) -> Message | None:
    if not client_msg_id:
        return None
    msg = (await db.execute(select(Message).where(Message.sender_id == user.id, Message.client_msg_id == client_msg_id))).scalar_one_or_none()
    if msg is not None and msg.conversation_id != conv.id:
        raise conflict("client_msg_id_reused")
    return msg


async def _reply_target(db: AsyncSession, conv: Conversation, user: User, reply_to_id: uuid.UUID | None, as_admin: bool) -> uuid.UUID | None:
    if reply_to_id is None:
        return None
    if as_admin:
        found = (await db.execute(select(Message.id).where(Message.id == reply_to_id, Message.conversation_id == conv.id))).first()
        if found is None:
            raise not_found("message_not_found")
    else:
        await visible_message(db, conv.id, reply_to_id, user.id)
    return reply_to_id


async def _send(
    db: AsyncSession, conv: Conversation, user: User, text: str, client_msg_id: str | None, reply_to_id: uuid.UUID | None,
    *, attachments: list[str] | None = None, msg_id: uuid.UUID | None = None, as_admin: bool = False,
) -> Message:
    if (dup := await _existing(db, user, client_msg_id, conv)) is not None:
        return dup
    pending = False if as_admin else await _request_gate(db, conv, user)
    text = await _check_text(user, text, pending=pending)
    if not text and not attachments:
        raise bad_request("empty_message")
    reply = await _reply_target(db, conv, user, reply_to_id, as_admin)
    await _check_rate(user.id)
    msg = Message(id=msg_id, sender_id=user.id, client_msg_id=client_msg_id, reply_to_id=reply, attachments=attachments or [], sent_as_admin=as_admin)
    try:
        async with db.begin_nested():
            return await _post(db, conv, msg, text)
    except IntegrityError:  # the same client_msg_id raced in from another tab
        dup = await _existing(db, user, client_msg_id, conv)
        if dup is None:
            raise
        return dup


async def post_as_member(db: AsyncSession, conv: Conversation, user: User, text: str, client_msg_id: str | None = None) -> Message:
    """A member's message into a conversation the server already picked for them (a "Report to admin" in their support
    chat), with every normal chat rule: length, links, spam, per-minute rate, ciphertext."""
    return await _send(db, conv, user, text, client_msg_id, None)


async def send_text(db: AsyncSession, conv_id: uuid.UUID, user: User, body: str, client_msg_id: str | None = None, reply_to_id: uuid.UUID | None = None) -> MessageOut:
    conv = await _writable(db, conv_id, user)
    msg = await _send(db, conv, user, body, client_msg_id, reply_to_id)
    await db.commit()
    return (await render(db, [msg], user))[0]


async def send_attachment(
    db: AsyncSession, conv_id: uuid.UUID, user: User, upload: UploadFile, body: str, client_msg_id: str | None = None, reply_to_id: uuid.UUID | None = None,
) -> MessageOut:
    """A photo, re-encoded like listing photos (EXIF/GPS dropped), encrypted with the conversation key and kept in
    private storage: members only."""
    conv = await _writable(db, conv_id, user)  # reject outsiders before doing any image work
    if (dup := await _existing(db, user, client_msg_id, conv)) is not None:
        return (await render(db, [dup], user))[0]
    if conv.request_state not in _KNOWN and conv.requested_by == user.id:
        raise forbidden("request_pending")  # no photos from strangers until they are accepted
    msg = await _photo_message(db, user, upload, body, client_msg_id, reply_to_id, again=lambda: _writable(db, conv_id, user))
    return (await render(db, [msg], user))[0]


async def admin_support_attachment(
    db: AsyncSession, conv_id: uuid.UUID, admin: User, upload: UploadFile, body: str, client_msg_id: str | None = None, reply_to_id: uuid.UUID | None = None,
) -> MessageOut:
    """An admin's photo reply in a support chat: the same re-encoding, sealing and private storage as a member's photo."""
    conv = await _support(db, conv_id)
    if (dup := await _existing(db, admin, client_msg_id, conv)) is not None:
        return (await render(db, [dup], admin))[0]
    msg = await _photo_message(db, admin, upload, body, client_msg_id, reply_to_id, again=lambda: _support(db, conv_id), as_admin=True)
    return (await render(db, [msg], admin))[0]


async def _photo_message(
    db: AsyncSession, user: User, upload: UploadFile, body: str, client_msg_id: str | None, reply_to_id: uuid.UUID | None,
    *, again: Callable[[], Awaitable[Conversation]], as_admin: bool = False,
) -> Message:
    """Re-encode, seal with the conversation key, store privately, then post the message. `again` re-reads the
    conversation after the image work (it may have changed meanwhile). Stored files are removed if anything fails."""
    await check_limit("chat_attachment", user.id.hex, get_settings().chat_attachments_per_hour, 3600)
    data, _ = await read_image_upload(upload)
    encoded = await run_in_threadpool(reencode, data)
    conv = await again()

    msg_id = uuid.uuid4()
    key = f"chat/{conv.id.hex}/{uuid.uuid4().hex}.enc"  # never derived from the uploaded name
    probe = Message(id=msg_id, conversation_id=conv.id, sender_id=user.id)
    dek = await chat_keys.dek(db, conv.id)
    storage = get_private_storage()
    keys = [key, _thumb(key)]
    try:
        await storage.put(key, chat_keys.seal_file(dek, probe, 0, "full", encoded.full), "application/octet-stream")
        await storage.put(_thumb(key), chat_keys.seal_file(dek, probe, 0, "thumb", encoded.thumb), "application/octet-stream")
        msg = await _send(db, conv, user, body, client_msg_id, reply_to_id, attachments=[key], msg_id=msg_id, as_admin=as_admin)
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
    stem, dot, ext = key.rpartition(".")
    return f"{stem}_t.{ext}"


async def attachment_bytes(db: AsyncSession, message: Message, index: int, thumb: bool) -> bytes:
    """Decrypted image bytes. The caller has already checked who may see the message."""
    if message.deleted_at or not 0 <= index < len(message.attachments):
        raise not_found("file_not_found")
    key = message.attachments[index]
    path = _thumb(key) if thumb else key
    try:
        stream = await get_private_storage().get_stream(path)
        blob = b"".join([chunk async for chunk in stream])
    except FileNotFoundError as e:
        raise not_found("file_not_found") from e
    if key.endswith(".webp"):  # stored before encryption (development data only, see migration 0013)
        return blob
    return chat_keys.open_file(await chat_keys.dek(db, message.conversation_id, message.key_version), message, index, "thumb" if thumb else "full", blob)


def _visible(member: ConversationMember):
    return [Message.created_at >= member.visible_from] if member.visible_from else []


async def visible_message(db: AsyncSession, conv_id: uuid.UUID, message_id: uuid.UUID, user_id: uuid.UUID) -> Message:
    member = await get_member(db, conv_id, user_id)
    msg = (await db.execute(select(Message).where(Message.id == message_id, Message.conversation_id == conv_id, *_visible(member)))).scalar_one_or_none()
    if msg is None:
        raise not_found("message_not_found")
    return msg


async def _own_message(db: AsyncSession, conv_id: uuid.UUID, message_id: uuid.UUID, user: User) -> Message:
    msg = await visible_message(db, conv_id, message_id, user.id)
    if msg.is_system or msg.sender_id != user.id:
        raise forbidden("not_your_message")
    if msg.deleted_at:
        raise bad_request("message_deleted")
    return msg


async def edit_message(db: AsyncSession, conv_id: uuid.UUID, message_id: uuid.UUID, user: User, body: str) -> MessageOut:
    """Own messages, within CHAT_EDIT_MINUTES. The earlier text is kept (encrypted) for reports."""
    msg = await _own_message(db, conv_id, message_id, user)
    conv = await _writable(db, conv_id, user)
    if utcnow() - msg.created_at > timedelta(minutes=get_settings().chat_edit_minutes):
        raise bad_request("edit_window_passed")
    text = await _check_text(user, body, pending=conv.request_state not in _KNOWN)
    if not text:
        raise bad_request("empty_message")
    old = await chat_keys.open_text(db, msg)
    if old == text:
        return (await render(db, [msg], user))[0]
    count = (await db.execute(select(func.count(MessageRevision.id)).where(MessageRevision.message_id == msg.id))).scalar_one()
    await chat_keys.keep_revision(db, msg, old, count + 1)
    await chat_keys.seal_text(db, msg, text)
    msg.edited_at = utcnow()
    await db.flush()
    out = (await render(db, [msg], None, texts={msg.id: text}))[0]
    events.queue(db, await member_ids(db, conv_id), {"type": "message_edited", "conversation_id": str(conv_id), "message": out.model_dump(mode="json")})
    await db.commit()
    return (await render(db, [msg], user, texts={msg.id: text}))[0]


async def delete_message(db: AsyncSession, conv_id: uuid.UUID, message_id: uuid.UUID, user: User) -> None:
    """Soft delete: everybody sees "message removed" at once; the ciphertext is purged after
    CHAT_DELETED_RETENTION_DAYS (kept longer while a report about it is open)."""
    msg = await _own_message(db, conv_id, message_id, user)
    msg.deleted_at = utcnow()
    events.queue(db, await member_ids(db, conv_id), {"type": "message_deleted", "conversation_id": str(conv_id), "message_id": str(msg.id), "seq": msg.seq})
    await db.commit()


async def history(
    db: AsyncSession, conv_id: uuid.UUID, user: User, before: uuid.UUID | None, limit: int, *, before_seq: int | None = None, after_seq: int | None = None,
) -> list[MessageOut]:
    """Newest `limit` messages, or the `limit` before message `before` / seq `before_seq`, or (catching up after a
    reconnect) the first `limit` after `after_seq`; returned oldest first. Opening the newest page marks the
    conversation read."""
    member = await get_member(db, conv_id, user.id)
    stmt = select(Message).where(Message.conversation_id == conv_id, *_visible(member))
    if before is not None:
        cursor = await visible_message(db, conv_id, before, user.id)
        before_seq = cursor.seq
    if after_seq is not None:
        rows = (await db.execute(stmt.where(Message.seq > after_seq).order_by(Message.seq).limit(limit))).scalars().all()
    else:
        if before_seq is not None:
            stmt = stmt.where(Message.seq < before_seq)
        rows = list(reversed((await db.execute(stmt.order_by(Message.seq.desc()).limit(limit))).scalars().all()))
    if before is None and before_seq is None and after_seq is None:
        await mark_read(db, member, None, user)
    return await render(db, list(rows), user, member=member)


async def render(
    db: AsyncSession, msgs: list[Message], viewer: User | None, *, texts: dict[uuid.UUID, str] | None = None, member: ConversationMember | None = None,
) -> list[MessageOut]:
    """Decrypt and shape messages for one viewer (None: what every member may see, used for live events)."""
    if not msgs:
        return []
    texts = dict(texts or {})
    todo = [m for m in msgs if m.id not in texts and not m.deleted_at]
    texts.update(await chat_keys.open_texts(db, todo))
    quote_ids = {m.reply_to_id for m in msgs if m.reply_to_id}
    quotes: dict[uuid.UUID, Message] = {}
    if quote_ids:
        q = select(Message).where(Message.id.in_(quote_ids), Message.conversation_id.in_({m.conversation_id for m in msgs}))
        if member is not None and member.visible_from:
            q = q.where(Message.created_at >= member.visible_from)
        quotes = {m.id: m for m in (await db.execute(q)).scalars()}
        texts.update(await chat_keys.open_texts(db, [m for m in quotes.values() if m.id not in texts and not m.deleted_at]))
    admin_view = bool(viewer and viewer.is_admin)

    def sender(m: Message) -> uuid.UUID | None:
        return m.sender_id if (not m.sent_as_admin or admin_view) else None

    out = []
    for m in msgs:
        quote = None
        if m.reply_to_id:
            qm = quotes.get(m.reply_to_id)
            quote = QuoteOut(
                id=m.reply_to_id, sender_id=sender(qm) if qm else None, from_admin=bool(qm and qm.sent_as_admin),
                body="" if not qm or qm.deleted_at else texts.get(qm.id, "")[:QUOTE_CHARS],
                attachment_count=qm.attachment_count if qm else 0, deleted=not qm or bool(qm.deleted_at),
            )
        out.append(MessageOut(
            id=m.id, conversation_id=m.conversation_id, seq=m.seq, sender_id=sender(m), from_admin=m.sent_as_admin,
            body="" if m.deleted_at else texts.get(m.id, ""), is_system=m.is_system, system_code=m.system_code,
            system_params=m.system_params or {}, attachment_count=m.attachment_count, reply_to=quote,
            client_msg_id=m.client_msg_id, created_at=m.created_at, edited_at=m.edited_at, deleted=bool(m.deleted_at),
        ))
    return out


# ----------------------------------------------------------------- receipts
def _is_request(conv: Conversation) -> bool:
    """A pending or declined request: no ticks, typing or presence leave this chat."""
    return conv.request_state not in _KNOWN


async def _receipt_audience(db: AsyncSession, conv: Conversation, member_id: uuid.UUID, *, read: bool) -> list[uuid.UUID]:
    """Who hears that `member_id` received / read: the other members; for "read" only those who share read receipts
    themselves (off = you neither send nor see). Nobody while the chat is a request."""
    if _is_request(conv):
        return []
    others = [u for u in await member_ids(db, conv.id) if u != member_id]
    if read and others:
        others = list((await db.execute(select(User.id).where(User.id.in_(others), User.chat_read_receipts.is_(True)))).scalars())
    return others


def _advance(db: AsyncSession, member: ConversationMember, kind: str, old: int, new: int) -> dict | None:
    """Record a forward move of a member's delivered / read point; the event to send, or None if nothing moved."""
    if new <= old:
        return None
    now = utcnow()
    db.add(ChatReceiptMark(conversation_id=member.conversation_id, user_id=member.user_id, kind=kind, seq=new, at=now))
    return {"type": f"message.{kind}", "conversation_id": str(member.conversation_id), "seq": new, "at": now.isoformat()}


async def mark_read(db: AsyncSession, member: ConversationMember, seq: int | None, user: User | None = None) -> None:
    """Read everything up to `seq` (default: all): the mark-range-read. Points only move forward (an older tab
    cannot move them back); reading also counts as delivered."""
    conv = (await db.execute(select(Conversation).where(Conversation.id == member.conversation_id))).scalar_one()
    upto = conv.last_seq if seq is None else min(seq, conv.last_seq)
    old_read, old_delivered = member.last_read_seq or 0, member.last_delivered_seq or 0
    member.last_read_at = utcnow()
    member.last_read_seq = max(old_read, upto)
    member.last_delivered_seq = max(old_delivered, member.last_read_seq)
    delivered_event = _advance(db, member, "delivered", old_delivered, member.last_delivered_seq)
    read_event = _advance(db, member, "read", old_read, member.last_read_seq)
    notes = (await db.execute(select(Notification).where(Notification.user_id == member.user_id, Notification.type.in_(("message", "message_request")), Notification.read_at.is_(None)))).scalars()
    for n in notes:
        if n.payload.get("conversation_id") == str(member.conversation_id):
            n.read_at = utcnow()
    events.queue(db, [member.user_id], {"type": "read", "conversation_id": str(member.conversation_id), "seq": member.last_read_seq})  # my other tabs
    if user is None:
        user = (await db.execute(select(User).where(User.id == member.user_id))).scalar_one()
    if delivered_event:
        events.queue(db, await _receipt_audience(db, conv, user.id, read=False), delivered_event)
    if read_event and user.chat_read_receipts:
        events.queue(db, await _receipt_audience(db, conv, user.id, read=True), read_event)
    await db.commit()


async def mark_delivered(db: AsyncSession, member: ConversationMember, seq: int) -> None:
    conv = (await db.execute(select(Conversation).where(Conversation.id == member.conversation_id))).scalar_one()
    upto = min(seq, conv.last_seq)
    event = _advance(db, member, "delivered", member.last_delivered_seq or 0, upto)
    if event is None:
        return
    member.last_delivered_seq = upto
    events.queue(db, await _receipt_audience(db, conv, member.user_id, read=False), event)
    await db.commit()


async def receipt(db: AsyncSession, user: User, conv_id: uuid.UUID, message_id: uuid.UUID) -> dict:
    """When my message reached / was seen by everyone else in the chat (None until all have). "Seen" only when
    both sides share read receipts, as for the ticks. Only for my own message (someone else's: not found)."""
    await get_member(db, conv_id, user.id)
    msg = (await db.execute(select(Message).where(Message.id == message_id, Message.conversation_id == conv_id, Message.sender_id == user.id))).scalar_one_or_none()
    if msg is None:
        raise not_found("message_not_found")
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one()
    others = [u for u in await member_ids(db, conv_id) if u != user.id]
    if _is_request(conv) or not others:
        return {"delivered_at": None, "read_at": None}

    async def when(kind: str) -> datetime | None:
        R = ChatReceiptMark
        rows = dict((await db.execute(
            select(R.user_id, func.min(R.at)).where(R.conversation_id == conv_id, R.user_id.in_(others), R.kind == kind, R.seq >= msg.seq).group_by(R.user_id)
        )).all())
        return max(rows.values()) if len(rows) == len(others) else None

    flags = (await db.execute(select(User.chat_read_receipts).where(User.id.in_(others)))).scalars().all()
    shared = user.chat_read_receipts and all(flags)
    return {"delivered_at": await when("delivered"), "read_at": await when("read") if shared else None}


_PRIVACY = {"read_receipts": "chat_read_receipts", "show_online": "chat_show_online", "show_typing": "chat_show_typing", "show_last_seen": "chat_show_last_seen"}


async def set_privacy(db: AsyncSession, user: User, **switches: bool) -> None:
    """Change any of the chat privacy switches; each is reciprocal (off = neither send nor see)."""
    for key, on in switches.items():
        setattr(user, _PRIVACY[key], bool(on))
    await db.commit()


async def note_offline(db: AsyncSession, user_id: uuid.UUID) -> None:
    """The person's last live connection closed: "last seen" (shown only to whom both sides allow)."""
    await db.execute(update(User).where(User.id == user_id).values(last_seen_at=utcnow()))
    await db.commit()


async def set_mute(db: AsyncSession, member: ConversationMember, hours: int | None) -> None:
    member.muted_until = utcnow() + timedelta(hours=hours) if hours else None
    await db.commit()


# ------------------------------------------------------------------ requests
async def _received_request(db: AsyncSession, conv_id: uuid.UUID, user: User) -> Conversation:
    await get_member(db, conv_id, user.id)
    conv = (await db.execute(select(Conversation).where(Conversation.id == conv_id))).scalar_one()
    if conv.request_state != RequestState.PENDING or conv.requested_by == user.id:
        raise bad_request("no_request")
    return conv


async def accept_request(db: AsyncSession, conv_id: uuid.UUID, user: User) -> None:
    conv = await _received_request(db, conv_id, user)
    conv.request_state, conv.request_decided_at = RequestState.ACCEPTED, utcnow()
    events.queue(db, await member_ids(db, conv.id), {"type": "conversation", "conversation_id": str(conv.id)})
    await db.commit()


async def decline_request(db: AsyncSession, conv_id: uuid.UUID, user: User) -> None:
    conv = await _received_request(db, conv_id, user)
    conv.request_state, conv.request_decided_at = RequestState.DECLINED, utcnow()
    events.queue(db, [user.id], {"type": "conversation", "conversation_id": str(conv.id)})  # the requester is not told
    await db.commit()


# ---------------------------------------------------------------- counters
async def unread_counts(db: AsyncSession, user_id: uuid.UUID, conv_ids: list[uuid.UUID] | None = None, *, requests: bool = False) -> dict[uuid.UUID, int]:
    """Unread messages per conversation. Requests the user received are counted apart (requests=True)."""
    M = ConversationMember
    received = and_(Conversation.request_state == RequestState.PENDING, Conversation.requested_by != user_id)
    stmt = (
        select(Message.conversation_id, func.count(Message.id))
        .join(M, M.conversation_id == Message.conversation_id)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(
            M.user_id == user_id,
            or_(Message.sender_id.is_(None), Message.sender_id != user_id, Message.sent_as_admin),
            Message.seq > M.last_read_seq,
            Message.deleted_at.is_(None),
            or_(M.visible_from.is_(None), Message.created_at >= M.visible_from),
            received if requests else ~received,
            # a declined request is gone for the one who declined it
            ~and_(Conversation.request_state == RequestState.DECLINED, Conversation.requested_by != user_id),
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


async def list_conversations(db: AsyncSession, user: User, limit: int = 100, *, box: str = "chats", q: str | None = None, only: uuid.UUID | None = None) -> list[ConversationOut]:
    """box=chats: everything but requests I received; box=requests: pending requests I received. A fixed number of
    queries, whatever the number of conversations. `q` matches names and context labels (never message text: the
    server cannot search encrypted bodies; the app searches loaded history on the device)."""
    M = ConversationMember
    received = and_(Conversation.request_state == RequestState.PENDING, Conversation.requested_by != user.id)
    declined_by_me = and_(Conversation.request_state == RequestState.DECLINED, Conversation.requested_by != user.id)
    stmt = select(Conversation, M).join(M, M.conversation_id == Conversation.id).where(M.user_id == user.id, ~declined_by_me)
    if only is not None:
        stmt = stmt.where(Conversation.id == only)
    else:
        stmt = stmt.where(received if box == "requests" else ~received)
    rows = (await db.execute(stmt.order_by(Conversation.last_message_at.desc().nullslast(), Conversation.created_at.desc()).limit(limit))).all()
    if not rows:
        return []
    convs = [c for c, _ in rows]
    mine_m = {c.id: m for c, m in rows}
    ids = [c.id for c in convs]
    member_rows = (await db.execute(select(M).where(M.conversation_id.in_(ids), M.user_id != user.id))).scalars().all()
    others: dict[uuid.UUID, list[ConversationMember]] = {}
    for m in member_rows:
        others.setdefault(m.conversation_id, []).append(m)
    people = {m.user_id for m in member_rows}
    names = await display_names(db, people, user)
    photos = dict((await db.execute(select(Profile.user_id, Profile.avatar_key).where(Profile.user_id.in_(people)))).all()) if people else {}
    flags = dict((await db.execute(select(User.id, User.chat_read_receipts).where(User.id.in_(people)))).all()) if people else {}
    gone = set((await db.execute(select(User.id).where(User.id.in_(people), User.status.in_(_GONE)))).scalars()) if people else set()
    unread = await unread_counts(db, user.id, ids, requests=box == "requests" and only is None)
    if only is not None:
        unread = {**unread, **await unread_counts(db, user.id, ids, requests=True)}
    ranked = (
        select(Message.id, func.row_number().over(partition_by=Message.conversation_id, order_by=Message.seq.desc()).label("n"))
        .join(M, and_(M.conversation_id == Message.conversation_id, M.user_id == user.id))
        .where(Message.conversation_id.in_(ids), or_(M.visible_from.is_(None), Message.created_at >= M.visible_from))
        .subquery()
    )
    last_msgs = list((await db.execute(select(Message).join(ranked, ranked.c.id == Message.id).where(ranked.c.n == 1))).scalars())
    last = {o.conversation_id: o for o in await render(db, last_msgs, user)}
    labels = await _context_labels(db, convs)
    mine, theirs = await blocks_of(db, user.id)
    running = await _running(db, convs)
    may_see_online, last_seen = await _partner_presence(db, user, mine | theirs)
    online = await realtime.get_broker().online(str(u) for u in may_see_online)

    out = []
    for c in convs:
        ms = sorted(others.get(c.id, []), key=lambda m: names.get(m.user_id, ("", None))[0])
        who = {m.user_id for m in ms}
        blocked = bool(who & (mine | theirs))
        title = ADMIN_NAME if c.kind == ConversationKind.SUPPORT else ", ".join(names.get(m.user_id, ("—",))[0] for m in ms) or None
        state = c.request_state
        if state == RequestState.DECLINED and c.requested_by == user.id:
            state = RequestState.PENDING  # the requester is never told about the decline
        hidden = not user.chat_read_receipts or state not in _KNOWN or any(not flags.get(m.user_id, True) for m in ms)
        out.append(ConversationOut(
            id=c.id, kind=c.kind, context_id=None if c.kind == ConversationKind.SUPPORT else c.context_id, last_message_at=c.last_message_at,
            title=title, context_label=labels.get(c.context_id) if c.context_id else None, unread=unread.get(c.id, 0),
            last_message=last.get(c.id),
            participants=[
                ParticipantOut(id=m.user_id, name=names.get(m.user_id, ("—", AccountType.USER))[0], account_type=names.get(m.user_id, ("—", AccountType.USER))[1],
                               online=str(m.user_id) in online, blocked_by_me=m.user_id in mine,
                               avatar_url=media_url(photos[m.user_id]) if c.kind != ConversationKind.SUPPORT and photos.get(m.user_id) else None,
                               last_seen_at=None if str(m.user_id) in online else last_seen.get(m.user_id))
                for m in ms
            ],
            can_send=not (who & gone) and (not blocked or c.id in running),
            request_state=state, requested_by_me=c.requested_by == user.id, muted_until=mine_m[c.id].muted_until,
            last_seq=c.last_seq, my_read_seq=mine_m[c.id].last_read_seq,
            others_delivered_seq=min((m.last_delivered_seq for m in ms), default=0),
            others_read_seq=None if hidden else min((m.last_read_seq for m in ms), default=0),
        ))
    if q:
        needle = q.casefold()
        out = [o for o in out if needle in (o.title or "").casefold() or needle in (o.context_label or "").casefold()]
    return out


async def one_conversation(db: AsyncSession, conv_id: uuid.UUID, user: User) -> ConversationOut:
    await get_member(db, conv_id, user.id)
    rows = await list_conversations(db, user, only=conv_id)
    if not rows:
        raise not_found("conversation_not_found")  # a request I declined
    return rows[0]


# ------------------------------------------------------------------- people
async def search_people(db: AsyncSession, user: User, q: str, account_type: AccountType | None, institution_id: uuid.UUID | None, limit: int = 20) -> list[PersonOut]:
    """By display name (+ account type, + institution for user accounts). Never email, phone, NID or address.
    Delivery accounts only for admins; admins never (support chat instead); only active accounts; no blocked pairs."""
    await check_limit("people_search", user.id.hex, get_settings().people_search_per_minute, 60)
    q = q.strip()
    if len(q) < 2:
        raise bad_request("query_too_short")
    allowed = {AccountType.USER, AccountType.SHOP} | ({AccountType.DELIVERY} if user.is_admin else set())
    types = allowed & ({account_type} if account_type else allowed)
    if not types:
        return []
    mine, theirs = await blocks_of(db, user.id)
    like = f"%{q.replace('%', '').replace('_', '')}%"
    stmt = (
        select(User.id, User.full_name, User.account_type, Shop.name, Institution.name_en)
        .outerjoin(Shop, Shop.owner_id == User.id)
        .outerjoin(Profile, Profile.user_id == User.id)
        .outerjoin(Institution, Institution.id == Profile.institution_id)
        .where(
            User.account_type.in_(types), User.status == AccountStatus.ACTIVE, User.id != user.id, User.id.notin_(mine | theirs),
            or_(and_(User.account_type == AccountType.SHOP, Shop.name.ilike(like)), and_(User.account_type != AccountType.SHOP, User.full_name.ilike(like))),
        )
        .order_by(User.full_name)
        .limit(limit)
    )
    if institution_id is not None:
        stmt = stmt.where(Profile.institution_id == institution_id)
    out = []
    for uid, full, kind, shop, inst in (await db.execute(stmt)).all():
        out.append(PersonOut(id=uid, name=shop if kind == AccountType.SHOP and shop else full, account_type=kind, institution=inst if kind == AccountType.USER else None))
    return out


# ----------------------------------------------------------------- realtime
async def _partner_presence(db: AsyncSession, user: User, blocked: set) -> tuple[set, dict]:
    """presence_audience for both switches at once, for the conversation list: whose "online" I may see, and the
    "last seen" of those who share it, in one query (the list already has my row and the blocked pairs)."""
    if not (user.chat_show_online or user.chat_show_last_seen):
        return set(), {}
    M = ConversationMember
    mine = select(M.conversation_id).join(Conversation, Conversation.id == M.conversation_id).where(M.user_id == user.id, Conversation.request_state.in_(_KNOWN))
    rows = (await db.execute(
        select(User.id, User.chat_show_online, User.chat_show_last_seen, User.last_seen_at)
        .join(M, M.user_id == User.id).where(M.conversation_id.in_(mine), M.user_id != user.id).distinct()
    )).all()
    rows = [r for r in rows if r.id not in blocked]
    online = {r.id for r in rows if user.chat_show_online and r.chat_show_online}
    seen = {r.id: r.last_seen_at for r in rows if user.chat_show_last_seen and r.chat_show_last_seen}
    return online, seen


async def presence_audience(db: AsyncSession, user_id: uuid.UUID, flag=User.chat_show_online) -> list[uuid.UUID]:
    """Who may learn that I am online, and whose "online" I may see (it works both ways): people I share a chat with
    that is not a request, minus blocked pairs, minus anyone (me included) who turned "show online" off.
    With `flag=User.chat_show_last_seen`: the same for "last seen"."""
    if not (await db.execute(select(flag).where(User.id == user_id))).scalar_one_or_none():
        return []
    M = ConversationMember
    mine = select(M.conversation_id).join(Conversation, Conversation.id == M.conversation_id).where(M.user_id == user_id, Conversation.request_state.in_(_KNOWN))
    partners = set((await db.execute(
        select(M.user_id).join(User, User.id == M.user_id).where(M.conversation_id.in_(mine), M.user_id != user_id, flag.is_(True)).distinct()
    )).scalars())
    a, b = await blocks_of(db, user_id)
    return list(partners - a - b)


async def typing_audience(db: AsyncSession, conv_id: uuid.UUID, user_id: uuid.UUID) -> list[uuid.UUID]:
    """Empty if the user is not a member, or the chat is still a request."""
    members = set(await member_ids(db, conv_id))
    if user_id not in members:
        return []
    state = (await db.execute(select(Conversation.request_state).where(Conversation.id == conv_id))).scalar_one()
    if state not in _KNOWN:
        return []
    a, b = await blocks_of(db, user_id)
    audience = members - a - b - {user_id}
    if not audience:
        return []
    shown = set((await db.execute(select(User.id).where(User.id.in_(audience | {user_id}), User.chat_show_typing.is_(True)))).scalars())
    if user_id not in shown:  # off: my typing goes nowhere (and I see nobody's: they are filtered the same way)
        return []
    return sorted(audience & shown)


# ------------------------------------------------------------- block/report
async def block(db: AsyncSession, user: User, other_id: uuid.UUID) -> None:
    if other_id == user.id:
        raise bad_request("cannot_block_self")
    if (await db.execute(select(User.id).where(User.id == other_id))).first() is None:
        raise not_found("user_not_found")
    if (await db.execute(select(UserBlock.id).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == other_id))).first() is None:
        db.add(UserBlock(blocker_id=user.id, blocked_id=other_id))
    # blocking someone who sent me a request declines it as well
    M2 = ConversationMember.__table__.alias("m2")
    received = (await db.execute(
        select(Conversation).join(ConversationMember, ConversationMember.conversation_id == Conversation.id).join(M2, M2.c.conversation_id == Conversation.id)
        .where(ConversationMember.user_id == user.id, M2.c.user_id == other_id, Conversation.request_state == RequestState.PENDING, Conversation.requested_by == other_id)
    )).scalars().all()
    for conv in received:
        conv.request_state, conv.request_decided_at = RequestState.DECLINED, utcnow()


async def unblock(db: AsyncSession, user: User, other_id: uuid.UUID) -> None:
    row = (await db.execute(select(UserBlock).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == other_id))).scalar_one_or_none()
    if row:
        await db.delete(row)


async def my_blocks(db: AsyncSession, user: User) -> list[tuple[uuid.UUID, str]]:
    stmt = select(UserBlock.blocked_id).where(UserBlock.blocker_id == user.id)
    ids = list((await db.execute(stmt)).scalars())
    names = await display_names(db, ids, user)
    return sorted(((i, names[i][0]) for i in ids if i in names), key=lambda r: r[1])


async def reportable_messages(db: AsyncSession, first: uuid.UUID, ids: list[uuid.UUID] | None, user: User) -> list[uuid.UUID]:
    """Only messages the reporter can actually see, all from one conversation. Returns them, first one first."""
    wanted = list(dict.fromkeys([first, *(ids or [])]))
    msg = (await db.execute(select(Message).where(Message.id == first))).scalar_one_or_none()
    if msg is None:
        raise not_found("message_not_found")
    for mid in wanted:
        await visible_message(db, msg.conversation_id, mid, user.id)  # 403 not a member / 404 elsewhere or hidden
    return wanted


async def attach_report_messages(db: AsyncSession, report: Report, message_ids: list[uuid.UUID]) -> None:
    db.add_all([ReportMessage(report_id=report.id, message_id=m) for m in message_ids])


async def reported_messages(db: AsyncSession, report_id: uuid.UUID) -> tuple[Report, list[Message]]:
    r = (await db.execute(select(Report).where(Report.id == report_id))).scalar_one_or_none()
    if r is None:
        raise not_found("message_not_found")
    msgs = list((await db.execute(
        select(Message).join(ReportMessage, ReportMessage.message_id == Message.id).where(ReportMessage.report_id == r.id).order_by(Message.conversation_id, Message.seq)
    )).scalars())
    if not msgs:
        raise not_found("message_not_found")
    return r, msgs


# ---------------------------------------------------------------- retention
OPEN_REPORTS = (ReportStatus.OPEN, ReportStatus.INVESTIGATING)


async def purge_deleted(db: AsyncSession) -> int:
    """Deleted more than CHAT_DELETED_RETENTION_DAYS ago and not under an open report: drop ciphertext, revisions and
    files for good. The row stays (seq, "message removed")."""
    cutoff = utcnow() - timedelta(days=get_settings().chat_deleted_retention_days)
    held = select(ReportMessage.message_id).join(Report, Report.id == ReportMessage.report_id).where(Report.status.in_(OPEN_REPORTS))
    msgs = list((await db.execute(
        select(Message).where(Message.deleted_at < cutoff, Message.purged_at.is_(None), Message.is_system.is_(False), Message.id.notin_(held)).limit(1000)
    )).scalars())
    storage = get_private_storage()
    for m in msgs:
        for key in m.attachments or []:
            for k in (key, _thumb(key)):
                try:
                    await storage.delete(k)
                except FileNotFoundError:
                    pass
        await db.execute(MessageRevision.__table__.delete().where(MessageRevision.message_id == m.id))
        m.body_ct, m.nonce, m.attachments, m.purged_at = None, None, [], utcnow()
    await db.commit()
    return len(msgs)
