"""listing_images table; drop the unused listings.image_keys

image_keys held unvalidated client strings and nothing ever uploaded a file, so there is nothing to carry over.

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-27
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "listing_images",
        sa.Column("listing_id", sa.Uuid(), nullable=False),
        sa.Column("key", sa.String(length=120), nullable=False),
        sa.Column("thumb_key", sa.String(length=120), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["listing_id"], ["listings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key"),
        sa.UniqueConstraint("thumb_key"),
    )
    op.create_index(op.f("ix_listing_images_listing_id"), "listing_images", ["listing_id"])
    with op.batch_alter_table("listings") as batch:
        batch.drop_column("image_keys")


def downgrade() -> None:
    with op.batch_alter_table("listings") as batch:
        batch.add_column(sa.Column("image_keys", sa.JSON(), nullable=False, server_default="[]"))
    op.drop_index(op.f("ix_listing_images_listing_id"), table_name="listing_images")
    op.drop_table("listing_images")
