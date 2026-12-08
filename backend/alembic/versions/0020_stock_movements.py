"""stock history and the low-stock level of a listing (Phase 23-3). History starts here: nothing is back-filled.

Revision ID: 0020
Revises: 0019
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    op.create_table(
        "stock_movements",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("listing_id", sa.Uuid(), sa.ForeignKey("listings.id", ondelete="CASCADE"), nullable=False),
        sa.Column("change", sa.Integer(), nullable=False),
        sa.Column("quantity_after", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=True),
        sa.Column("order_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
    )
    op.create_index("ix_stock_movements_listing_id", "stock_movements", ["listing_id", "id"])
    with op.batch_alter_table("listings") as b:
        b.add_column(sa.Column("low_stock_at", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("listings") as b:
        b.drop_column("low_stock_at")
    op.drop_table("stock_movements")
