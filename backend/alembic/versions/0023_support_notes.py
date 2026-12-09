"""internal notes on support chats (Phase 23-4)

Revision ID: 0023
Revises: 0022
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

T = app.models.base.UTCDateTime

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "support_notes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("conversation_id", sa.Uuid(), sa.ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("nonce", sa.LargeBinary(), nullable=False),
        sa.Column("body_ct", sa.LargeBinary(), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", T(), nullable=False),
    )
    op.create_index("ix_support_notes_conversation_id", "support_notes", ["conversation_id"])


def downgrade() -> None:
    op.drop_index("ix_support_notes_conversation_id", table_name="support_notes")
    op.drop_table("support_notes")
