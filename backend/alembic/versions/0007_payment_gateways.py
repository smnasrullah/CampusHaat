"""payment gateways: api channel on payments, provider payment id, webhook replay table

- payments: channel (manual | api, existing rows are manual), gateway_ref (bKash paymentId, unique per method),
  gateway_status / gateway_expires_at / gateway_checked_at. New payment statuses `initiated` and `failed` need no
  DDL: enums are VARCHAR without a CHECK constraint (see app.models.base.enum_type).
- webhook_events: one row per accepted provider notification, unique (provider, message_id) -> replays are no-ops.

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-27
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime
METHOD = ("bkash", "nagad", "cod", "cash_at_pickup", "escrow")


def upgrade() -> None:
    with op.batch_alter_table("payments") as b:
        b.add_column(sa.Column("channel", sa.Enum("manual", "api", name="paymentchannel", native_enum=False, length=40), nullable=False, server_default="manual"))
        b.add_column(sa.Column("gateway_ref", sa.String(100), nullable=True))
        b.add_column(sa.Column("gateway_status", sa.String(40), nullable=True))
        b.add_column(sa.Column("gateway_expires_at", T(), nullable=True))
        b.add_column(sa.Column("gateway_checked_at", T(), nullable=True))
        b.create_unique_constraint("uq_payments_method_gateway_ref", ["method", "gateway_ref"])

    op.create_table(
        "webhook_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("provider", sa.Enum(*METHOD, name="paymentmethod", native_enum=False, length=40), nullable=False),
        sa.Column("message_id", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(40), nullable=False),
        sa.Column("payment_id", sa.Uuid(), nullable=True),
        sa.Column("outcome", sa.String(40), nullable=False),
        sa.Column("created_at", T(), nullable=False),
        sa.UniqueConstraint("provider", "message_id", name="uq_webhook_events_provider_message_id"),
    )
    op.create_index("ix_webhook_events_payment_id", "webhook_events", ["payment_id"])


def downgrade() -> None:
    op.drop_index("ix_webhook_events_payment_id", table_name="webhook_events")
    op.drop_table("webhook_events")
    with op.batch_alter_table("payments") as b:
        b.drop_constraint("uq_payments_method_gateway_ref", type_="unique")
        for c in ("gateway_checked_at", "gateway_expires_at", "gateway_status", "gateway_ref", "channel"):
            b.drop_column(c)
