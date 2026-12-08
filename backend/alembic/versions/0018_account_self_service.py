"""account self service (Phase 23-1): when the university last changed, and listings hidden by deactivating

Revision ID: 0018
Revises: 0017
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    with op.batch_alter_table("profiles") as b:
        b.add_column(sa.Column("institution_changed_at", T(timezone=True), nullable=True))
    with op.batch_alter_table("listings") as b:
        b.add_column(sa.Column("hidden_with_account", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    # the old code knows no deactivated accounts: they become active again, their listings stay paused
    op.execute("UPDATE users SET status = 'active' WHERE status = 'deactivated'")
    with op.batch_alter_table("listings") as b:
        b.drop_column("hidden_with_account")
    with op.batch_alter_table("profiles") as b:
        b.drop_column("institution_changed_at")
