"""Listing management (Phase 23-1)

- listings: sold_marked_at, archived_at, archived_from, removed_reason, view_count; stock may not be negative.
  The status "paused" needs no schema change (the column is a plain VARCHAR).
- listing_view_days: one row per visitor, listing and day, so a view is counted once. Hashes only.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-08
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    op.execute("UPDATE listings SET quantity = 0 WHERE quantity < 0")
    with op.batch_alter_table("listings") as b:
        b.add_column(sa.Column("sold_marked_at", T(timezone=True), nullable=True))
        b.add_column(sa.Column("archived_at", T(timezone=True), nullable=True))
        b.add_column(sa.Column("archived_from", sa.String(40), nullable=True))
        b.add_column(sa.Column("removed_reason", sa.String(500), nullable=True))
        b.add_column(sa.Column("view_count", sa.Integer(), nullable=False, server_default="0"))
        b.create_check_constraint("ck_listings_quantity_not_negative", "quantity >= 0")
    op.create_table(
        "listing_view_days",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("listing_id", sa.Uuid(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("visitor", sa.String(64), nullable=False),
        sa.ForeignKeyConstraint(["listing_id"], ["listings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("listing_id", "day", "visitor"),
    )
    op.create_index("ix_listing_view_days_day", "listing_view_days", ["day"])


def downgrade() -> None:
    op.drop_index("ix_listing_view_days_day", table_name="listing_view_days")
    op.drop_table("listing_view_days")
    op.execute("UPDATE listings SET status = 'archived' WHERE status = 'paused'")  # the old code knows no "paused"
    with op.batch_alter_table("listings") as b:
        b.drop_constraint("ck_listings_quantity_not_negative", type_="check")
        for name in ("view_count", "removed_reason", "archived_from", "archived_at", "sold_marked_at"):
            b.drop_column(name)
