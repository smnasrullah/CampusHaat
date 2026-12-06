"""support_reports: the "Report to admin" queue (footer button, Phase 19-3)

One row per report: category, status (open / in_progress / resolved), assignee, the account's `support` conversation
and the first message. The text itself is an encrypted message in that conversation; this table has no text column.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-06
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime
CATEGORIES = ("bug", "payment", "delivery", "account", "abuse", "other")
STATUSES = ("open", "in_progress", "resolved")


def upgrade() -> None:
    op.create_table(
        "support_reports",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("message_id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.Enum(*CATEGORIES, name="supportreportcategory", native_enum=False, length=40), nullable=False),
        sa.Column("status", sa.Enum(*STATUSES, name="supportreportstatus", native_enum=False, length=40), nullable=False),
        sa.Column("assignee_id", sa.Uuid(), nullable=True),
        sa.Column("resolved_at", T(timezone=True), nullable=True),
        sa.Column("resolved_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assignee_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["resolved_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_support_reports_account_id", "support_reports", ["account_id"])
    op.create_index("ix_support_reports_conversation_id", "support_reports", ["conversation_id"])
    op.create_index("ix_support_reports_assignee_id", "support_reports", ["assignee_id"])
    op.create_index("ix_support_reports_status_created_at", "support_reports", ["status", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_support_reports_status_created_at", table_name="support_reports")
    op.drop_index("ix_support_reports_assignee_id", table_name="support_reports")
    op.drop_index("ix_support_reports_conversation_id", table_name="support_reports")
    op.drop_index("ix_support_reports_account_id", table_name="support_reports")
    op.drop_table("support_reports")
