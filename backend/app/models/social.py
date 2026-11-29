import uuid
from datetime import datetime

from sqlalchemy import DDL, JSON, CheckConstraint, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid, event
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import UTCDateTime, Base, IdMixin, TimestampMixin, enum_type, utcnow
from app.models.enums import ConversationKind, ReportStatus, ReportTarget, ReviewContext


class Conversation(Base, IdMixin, TimestampMixin):
    __tablename__ = "conversations"

    kind: Mapped[ConversationKind] = mapped_column(enum_type(ConversationKind), default=ConversationKind.DIRECT)
    context_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)  # listing/order/posting id
    last_message_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class ConversationMember(Base, IdMixin):
    __tablename__ = "conversation_members"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id"),)

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    last_read_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # NULL = sees the whole history. Set for a member added later (the courier of an order chat sees nothing older).
    visible_from: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class Message(Base, IdMixin):
    """System messages (is_system) are written by the server only and can never be changed or removed:
    ORM guard below, plus a trigger on PostgreSQL. They are evidence in disputes."""

    __tablename__ = "messages"
    __table_args__ = (Index("ix_messages_conversation_id_created_at", "conversation_id", "created_at", "id"),)

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    sender_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # NULL = system message
    body: Mapped[str] = mapped_column(Text)
    attachments: Mapped[list[str]] = mapped_column(JSON, default=list)  # private storage keys, never sent to clients
    is_system: Mapped[bool] = mapped_column(default=False)
    system_code: Mapped[str | None] = mapped_column(String(60), nullable=True)  # the UI translates it; body = English
    system_params: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)

    @property
    def attachment_count(self) -> int:
        return len(self.attachments or [])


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

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(60))
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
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
