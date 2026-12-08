"""chat_receipt_marks + typing / last-seen privacy (Phase 23-0)

- chat_receipt_marks: one row each time a member's delivered or read point moves forward (conversation, member, kind,
  seq, at). "Seen 14:32" for a message = the first read mark at or past its seq. No text.
- users.chat_show_typing, users.chat_show_last_seen (default true, reciprocal like read receipts), users.last_seen_at.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-08
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    op.create_table(
        "chat_receipt_marks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("seq", sa.BigInteger(), nullable=False),
        sa.Column("at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_chat_receipt_marks_lookup", "chat_receipt_marks", ["conversation_id", "user_id", "kind", "seq"])
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("chat_show_typing", sa.Boolean(), nullable=False, server_default=sa.text("true")))
        b.add_column(sa.Column("chat_show_last_seen", sa.Boolean(), nullable=False, server_default=sa.text("true")))
        b.add_column(sa.Column("last_seen_at", T(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.drop_column("last_seen_at")
        b.drop_column("chat_show_last_seen")
        b.drop_column("chat_show_typing")
    op.drop_index("ix_chat_receipt_marks_lookup", table_name="chat_receipt_marks")
    op.drop_table("chat_receipt_marks")
