"""a payout that never arrived can be reversed (Phase 23-4)

Revision ID: 0022
Revises: 0021
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

T = app.models.base.UTCDateTime

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("payouts") as b:
        b.add_column(sa.Column("failed_reason", sa.Text(), nullable=True))
        b.add_column(sa.Column("failed_at", T(), nullable=True))
        b.add_column(sa.Column("failed_by", sa.Uuid(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("payouts") as b:
        b.drop_column("failed_by")
        b.drop_column("failed_at")
        b.drop_column("failed_reason")
