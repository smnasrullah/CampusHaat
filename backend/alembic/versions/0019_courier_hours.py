"""courier working hours and last activity (Phase 23-2)

Revision ID: 0019
Revises: 0018
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    with op.batch_alter_table("delivery_profiles") as b:
        b.add_column(sa.Column("work_days", sa.JSON(), nullable=False, server_default="[]"))
        b.add_column(sa.Column("work_start", sa.String(5), nullable=True))
        b.add_column(sa.Column("work_end", sa.String(5), nullable=True))
        b.add_column(sa.Column("last_active_at", T(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("delivery_profiles") as b:
        for name in ("last_active_at", "work_end", "work_start", "work_days"):
            b.drop_column(name)
