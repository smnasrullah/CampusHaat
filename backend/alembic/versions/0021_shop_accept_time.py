"""a shop's own "accept within" time (Phase 23-3)

Revision ID: 0021
Revises: 0020
"""
import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("shops") as b:
        b.add_column(sa.Column("accept_within_minutes", sa.Integer(), nullable=False, server_default="60"))


def downgrade() -> None:
    with op.batch_alter_table("shops") as b:
        b.drop_column("accept_within_minutes")
