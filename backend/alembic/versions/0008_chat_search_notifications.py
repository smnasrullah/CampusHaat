"""chat, search and notifications (Phase 6)

- chat: system message codes + final-row trigger (PostgreSQL), history index, member visibility cut-off, user blocks
- search: normalised search columns on listings and postings (backfilled), pg_trgm + full-text GIN indexes
- notifications: preferences, push subscriptions, delivery outbox

Revision ID: 0008
Revises: 0007
Create Date: 2026-11-27
"""
import sqlalchemy as sa
from alembic import op

import app.models.base
from app.models import Listing, Posting
from app.models.search import search_values

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime
SEARCH = ("search_title", "search_doc", "search_body")
# columns the normaliser reads, per table
SOURCES = {
    "listings": (Listing, ["title", "description", "author", "isbn", "course_code", "brand", "publisher"], []),
    "postings": (Posting, ["title", "description"], ["skills"]),
}
EVENTS = ("offer_new", "offer_selected", "fee_verified", "delivered", "message", "kyc")


def _E(*values, name):
    return sa.Enum(*values, name=name, native_enum=False, length=40)


def _check_trigrams(bind) -> None:
    """pg_trgm silently ignores letters the database locale does not know (e.g. LC_CTYPE=C ignores all Bangla)."""
    n = bind.execute(sa.text("SELECT cardinality(show_trgm('গণিত'))")).scalar()
    if n < 5:
        raise RuntimeError("This database's locale cannot index Bangla text (use a UTF-8 LC_CTYPE, not C/POSIX).")


def _backfill(bind) -> None:
    for name, (model, text_cols, json_cols) in SOURCES.items():
        table = sa.table(
            name,
            sa.column("id", sa.Uuid()),
            *[sa.column(c, sa.Text()) for c in text_cols],
            *[sa.column(c, sa.JSON()) for c in json_cols],
            *[sa.column(c, sa.Text()) for c in SEARCH],
        )
        last = None
        while True:
            q = sa.select(table).order_by(table.c.id).limit(500)
            if last is not None:
                q = q.where(table.c.id > last)
            rows = bind.execute(q).all()
            if not rows:
                break
            for row in rows:
                bind.execute(table.update().where(table.c.id == row.id).values(**search_values(model, row)))
            last = rows[-1].id


def upgrade() -> None:
    bind = op.get_bind()
    pg = bind.dialect.name == "postgresql"
    if pg:
        op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
        _check_trigrams(bind)

    # ------------------------------------------------------------ chat
    with op.batch_alter_table("conversation_members") as b:
        b.add_column(sa.Column("visible_from", T(), nullable=True))
    with op.batch_alter_table("messages") as b:
        b.add_column(sa.Column("system_code", sa.String(60), nullable=True))
        b.add_column(sa.Column("system_params", sa.JSON(), nullable=False, server_default="{}"))
    op.create_index("ix_messages_conversation_id_created_at", "messages", ["conversation_id", "created_at", "id"])
    if pg:
        op.execute(
            "CREATE OR REPLACE FUNCTION messages_system_final() RETURNS trigger LANGUAGE plpgsql AS $$ "
            "BEGIN RAISE EXCEPTION 'system messages are final (%)', TG_OP; END $$"
        )
        op.execute(
            "CREATE TRIGGER messages_system_final BEFORE UPDATE OR DELETE ON messages "
            "FOR EACH ROW WHEN (OLD.is_system) EXECUTE FUNCTION messages_system_final()"
        )
    op.create_table(
        "user_blocks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("blocker_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("blocked_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", T(), nullable=False),
        sa.UniqueConstraint("blocker_id", "blocked_id", name="uq_user_blocks_blocker_id_blocked_id"),
        sa.CheckConstraint("blocker_id <> blocked_id", name="not_self"),
    )
    op.create_index("ix_user_blocks_blocker_id", "user_blocks", ["blocker_id"])
    op.create_index("ix_user_blocks_blocked_id", "user_blocks", ["blocked_id"])

    # ---------------------------------------------------------- search
    for name in SOURCES:
        with op.batch_alter_table(name) as b:
            for column in SEARCH:
                b.add_column(sa.Column(column, sa.Text(), nullable=False, server_default=""))
    _backfill(bind)
    for name in SOURCES:
        for column in ("search_title", "search_doc"):
            op.create_index(f"ix_{name}_{column}_trgm", name, [column], postgresql_using="gin", postgresql_ops={column: "gin_trgm_ops"})
        if pg:
            op.execute(f"CREATE INDEX ix_{name}_search_body_fts ON {name} USING gin (to_tsvector('simple', search_body))")

    # --------------------------------------------------- notifications
    op.create_table(
        "notification_preferences",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("channels", sa.JSON(), nullable=False),
        sa.Column("email_digest_at", T(), nullable=True),
        sa.Column("email_digest_until", T(), nullable=True),
        sa.Column("push_digest_at", T(), nullable=True),
        sa.Column("push_digest_until", T(), nullable=True),
        sa.Column("created_at", T(), nullable=False),
        sa.Column("updated_at", T(), nullable=False),
    )
    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("user_sessions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("endpoint_idx", sa.String(64), nullable=False),
        sa.Column("endpoint_enc", sa.Text(), nullable=False),
        sa.Column("p256dh_enc", sa.Text(), nullable=False),
        sa.Column("auth_enc", sa.Text(), nullable=False),
        sa.Column("created_at", T(), nullable=False),
        sa.UniqueConstraint("endpoint_idx", name="uq_push_subscriptions_endpoint_idx"),
    )
    op.create_index("ix_push_subscriptions_user_id", "push_subscriptions", ["user_id"])
    op.create_index("ix_push_subscriptions_session_id", "push_subscriptions", ["session_id"])
    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("notification_id", sa.Uuid(), sa.ForeignKey("notifications.id", ondelete="CASCADE"), nullable=True),
        sa.Column("event", _E(*EVENTS, name="notifyevent"), nullable=False),
        sa.Column("kind", sa.String(60), nullable=False),
        sa.Column("channel", _E("email", "push", name="deliverychannel"), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("status", _E("pending", "sent", "skipped", "failed", name="deliverystatus"), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("next_attempt_at", T(), nullable=False),
        sa.Column("sent_at", T(), nullable=True),
        sa.Column("created_at", T(), nullable=False),
    )
    op.create_index("ix_notification_deliveries_user_id", "notification_deliveries", ["user_id"])
    op.create_index("ix_notification_deliveries_notification_id", "notification_deliveries", ["notification_id"])
    op.create_index("ix_notification_deliveries_created_at", "notification_deliveries", ["created_at"])
    op.create_index("ix_notification_deliveries_status_next_attempt_at", "notification_deliveries", ["status", "next_attempt_at"])


def downgrade() -> None:
    bind = op.get_bind()
    pg = bind.dialect.name == "postgresql"
    for table in ("notification_deliveries", "push_subscriptions", "notification_preferences"):
        op.drop_table(table)
    for name in SOURCES:
        if pg:
            op.execute(f"DROP INDEX IF EXISTS ix_{name}_search_body_fts")
        for column in ("search_title", "search_doc"):
            op.drop_index(f"ix_{name}_{column}_trgm", table_name=name)
        with op.batch_alter_table(name) as b:
            for column in SEARCH:
                b.drop_column(column)
    op.drop_table("user_blocks")
    if pg:
        op.execute("DROP TRIGGER IF EXISTS messages_system_final ON messages")
        op.execute("DROP FUNCTION IF EXISTS messages_system_final()")
    op.drop_index("ix_messages_conversation_id_created_at", table_name="messages")
    with op.batch_alter_table("messages") as b:
        b.drop_column("system_params")
        b.drop_column("system_code")
    with op.batch_alter_table("conversation_members") as b:
        b.drop_column("visible_from")
    # the pg_trgm extension stays: other objects may use it
