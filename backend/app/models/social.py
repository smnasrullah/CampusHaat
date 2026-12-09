import uuid
from datetime import datetime

from sqlalchemy import DDL, JSON, BigInteger, CheckConstraint, ForeignKey, Index, Integer, LargeBinary, String, Text, UniqueConstraint, Uuid, event, false
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import UTCDateTime, Base, IdMixin, TimestampMixin, enum_type, utcnow
from app.models.enums import ConversationKind, ReportStatus, ReportTarget, RequestState, ReviewContext, SupportReportCategory, SupportReportStatus


class Conversation(Base, IdMixin, TimestampMixin):
    """`support`: one per account, context_id = that account's id; the account is the only member and admins answer
    as "CampusHaat Admin" (they are never members). `request_state` is the message-request flow of `direct` chats
    between strangers (services/chat.py)."""

    __tablename__ = "conversations"

    kind: Mapped[ConversationKind] = mapped_column(enum_type(ConversationKind), default=ConversationKind.DIRECT)
    context_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)  # listing/order/posting/contract id, support: the account
    last_message_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    request_state: Mapped[RequestState] = mapped_column(enum_type(RequestState), default=RequestState.NONE, server_default=RequestState.NONE.value)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    request_decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # monotonic per conversation: messages.seq is taken from here with one UPDATE ... RETURNING
    last_seq: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")


class ConversationKey(Base, IdMixin):
    """The conversation's AES-256 data key, wrapped by MESSAGE_MASTER_KEYS (core/msgcrypto.py). Rotating the master key
    re-wraps these rows; `version` lets a conversation get a new data key later without touching old messages."""

    __tablename__ = "conversation_keys"
    __table_args__ = (UniqueConstraint("conversation_id", "version"),)

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    wrapped_dek: Mapped[str] = mapped_column(Text)
    kek_id: Mapped[str] = mapped_column(String(16), index=True)  # fingerprint of the master key that wrapped it
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class ConversationMember(Base, IdMixin):
    __tablename__ = "conversation_members"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id"),)

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    last_read_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # NULL = sees the whole history. Set for a member added later (the courier of an order chat sees nothing older).
    visible_from: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # ticks: the highest seq this member's devices received / read
    last_delivered_seq: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    last_read_seq: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    muted_until: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class ChatReceiptMark(Base, IdMixin):
    """One row each time a member's delivered or read point moves forward: when message `seq` was delivered / seen is
    the first mark of that kind at or past it ("Seen 14:32"). A range per row, not a row per message. No text."""

    __tablename__ = "chat_receipt_marks"
    __table_args__ = (Index("ix_chat_receipt_marks_lookup", "conversation_id", "user_id", "kind", "seq"),)

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(10))  # delivered | read
    seq: Mapped[int] = mapped_column(BigInteger)
    at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Message(Base, IdMixin):
    """The body is never stored in plain text: body_ct is AES-256-GCM under the conversation's data key
    (key_version), with conversation + message + sender as associated data (core/msgcrypto.py).

    System messages (is_system) are written by the server only and can never be changed or removed:
    ORM guard below, plus a trigger on PostgreSQL. They are evidence in disputes.
    A deleted message keeps its ciphertext (reports, disputes) until the retention sweep sets purged_at and drops it."""

    __tablename__ = "messages"
    __table_args__ = (
        Index("ix_messages_conversation_id_created_at", "conversation_id", "created_at", "id"),
        UniqueConstraint("conversation_id", "seq", name="uq_messages_conversation_seq"),
        UniqueConstraint("sender_id", "client_msg_id", name="uq_messages_sender_client_id"),
    )

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    sender_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # NULL = system message
    # an admin answering in a support chat: sender_id is the admin, shown to the account as "CampusHaat Admin"
    sent_as_admin: Mapped[bool] = mapped_column(default=False, server_default=false())
    seq: Mapped[int] = mapped_column(BigInteger)
    client_msg_id: Mapped[str | None] = mapped_column(String(64), nullable=True)  # the sender's retry key
    reply_to_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    body_ct: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)  # NULL once purged
    nonce: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    cipher: Mapped[str] = mapped_column(String(20), default="aes256gcm-v1")  # an E2EE scheme would add a value
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    attachments: Mapped[list[str]] = mapped_column(JSON, default=list)  # private storage keys (ciphertext), never sent to clients
    is_system: Mapped[bool] = mapped_column(default=False)
    system_code: Mapped[str | None] = mapped_column(String(60), nullable=True)  # the UI translates it; body = English
    system_params: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    edited_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True, index=True)
    purged_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    @property
    def attachment_count(self) -> int:
        return 0 if self.deleted_at else len(self.attachments or [])


class SupportReport(Base, IdMixin, TimestampMixin):
    """One "Report to admin" (footer button): the queue row only. The text is a normal encrypted message in the account's
    `support` conversation (`message_id` = the first one); this row never holds text, so the inbox list can show
    category, status and assignee without anyone decrypting a thing."""

    __tablename__ = "support_reports"
    __table_args__ = (Index("ix_support_reports_status_created_at", "status", "created_at"),)

    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"))
    category: Mapped[SupportReportCategory] = mapped_column(enum_type(SupportReportCategory))
    status: Mapped[SupportReportStatus] = mapped_column(enum_type(SupportReportStatus), default=SupportReportStatus.OPEN)
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class SupportNote(Base, IdMixin):
    """An admin's internal note on a support chat. Sealed with the conversation's key like a message (its associated data
    marks it as a note, so it can never be passed off as one); the account never sees it. No edit, no delete."""

    __tablename__ = "support_notes"

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    body_ct: Mapped[bytes] = mapped_column(LargeBinary)
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class MessageRevision(Base, IdMixin):
    """The text a message had before an edit (encrypted like the message). Only an admin reading a REPORTED message sees
    it, so an edit cannot hide what was sent. Purged with the message."""

    __tablename__ = "message_revisions"

    message_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    revision: Mapped[int] = mapped_column(Integer)
    body_ct: Mapped[bytes] = mapped_column(LargeBinary)
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)  # when it was replaced


class ReportMessage(Base, IdMixin):
    """The messages a reporter chose. An admin can decrypt exactly these, nothing else of the conversation."""

    __tablename__ = "report_messages"
    __table_args__ = (UniqueConstraint("report_id", "message_id"),)

    report_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("reports.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)


@event.listens_for(Message, "before_update")
@event.listens_for(Message, "before_delete")
def _system_messages_are_final(mapper, connection, target):  # noqa: ARG001
    if target.is_system:
        raise RuntimeError("system messages cannot be changed or deleted")


# The same rule inside PostgreSQL (raw SQL, other tools). Migration 0008 creates it; this covers create_all (tests).
for _sql in (
    "CREATE OR REPLACE FUNCTION messages_system_final() RETURNS trigger LANGUAGE plpgsql AS $$ "
    "BEGIN RAISE EXCEPTION 'system messages are final (%%)', TG_OP; END $$",
    "CREATE TRIGGER messages_system_final BEFORE UPDATE OR DELETE ON messages "
    "FOR EACH ROW WHEN (OLD.is_system) EXECUTE FUNCTION messages_system_final()",
):
    event.listen(Message.__table__, "after_create", DDL(_sql).execute_if(dialect="postgresql"))


class UserBlock(Base, IdMixin):
    """`blocker_id` no longer wants to hear from `blocked_id` (rules: services/chat.py)."""

    __tablename__ = "user_blocks"
    __table_args__ = (UniqueConstraint("blocker_id", "blocked_id"), CheckConstraint("blocker_id <> blocked_id", name="not_self"))

    blocker_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    blocked_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Review(Base, IdMixin, TimestampMixin):
    __tablename__ = "reviews"
    __table_args__ = (
        UniqueConstraint("reviewer_id", "context", "context_id"),
        CheckConstraint("rating >= 1 AND rating <= 5", name="rating_1_5"),
    )

    reviewer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    reviewee_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    context: Mapped[ReviewContext] = mapped_column(enum_type(ReviewContext))
    context_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    rating: Mapped[int] = mapped_column(Integer)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewee_role: Mapped[str] = mapped_column(String(20))  # seller | buyer | courier | freelancer | client


class Report(Base, IdMixin, TimestampMixin):
    __tablename__ = "reports"

    reporter_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    target_type: Mapped[ReportTarget] = mapped_column(enum_type(ReportTarget), index=True)
    target_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    reason: Mapped[str] = mapped_column(String(60))
    details: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_keys: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[ReportStatus] = mapped_column(enum_type(ReportStatus), default=ReportStatus.OPEN, index=True)
    admin_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    admin_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    action_taken: Mapped[str | None] = mapped_column(String(60), nullable=True)


class Notification(Base, IdMixin):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_id_created_at", "user_id", "created_at"),)  # newest first, a page at a time

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(60))
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    # where it leads: a kind of services/notification_targets.REGISTRY and the entity's id; never a URL
    target_kind: Mapped[str] = mapped_column(String(30), default="home", server_default="home")
    target_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


class AuditLog(Base, IdMixin):
    """Append-only: the ORM refuses UPDATE / DELETE and PostgreSQL triggers (migration 0010) also refuse TRUNCATE."""

    __tablename__ = "audit_logs"

    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(80), index=True)
    target_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    meta: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


@event.listens_for(AuditLog, "before_update")
@event.listens_for(AuditLog, "before_delete")
def _audit_log_is_append_only(mapper, connection, target):  # noqa: ARG001
    raise RuntimeError("audit logs are append-only")


# The same rule inside PostgreSQL (raw SQL, other tools). Migration 0010 creates it; this covers create_all (tests).
for _sql in (
    "CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ "
    "BEGIN RAISE EXCEPTION 'audit_logs is append-only (%%)', TG_OP; END $$",
    "CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs "
    "FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only()",
    "CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs "
    "FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only()",
):
    event.listen(AuditLog.__table__, "after_create", DDL(_sql).execute_if(dialect="postgresql"))
