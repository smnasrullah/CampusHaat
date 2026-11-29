"""money: double-entry ledger, refunds, weekly payouts, payee wallets, TrxID registry, idempotency keys

- orders: commission_percent (fixed when the courier is chosen), released_at (held money settled)
- payments: fee_amount / items_amount breakdown (escrow orders pay item price + fee in one transfer)
- payouts: reshaped from "one per order, courier only" to "one per transfer to a payee (courier or seller)".
  The old table is only dropped when it is EMPTY (pre-launch); otherwise the migration stops so a human decides.
- ledger_transactions / ledger_entries are append-only: on PostgreSQL a trigger refuses UPDATE and DELETE.
- trx_ids is backfilled from existing payments so an old TrxID can never be reused.

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-27
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def E(*values, name):  # portable enum like app.models.base.enum_type (VARCHAR, no native type)
    return sa.Enum(*values, name=name, native_enum=False, length=40)


METHOD = ("bkash", "nagad", "cod", "cash_at_pickup", "escrow")
ACCOUNT_KIND = ("platform_escrow", "buyer_funds", "courier_payable", "seller_payable", "refunds", "platform_revenue", "platform_expense")
TXN_KIND = ("payment", "release", "refund_approved", "refund_paid", "payout")
ORDER_STATUS = (
    "placed", "seller_accepted", "seller_rejected", "cancelled", "ready_for_pickup", "awaiting_courier_selection", "awaiting_fee_payment",
    "fee_verifying", "courier_assigned", "picked_up_by_courier", "out_for_delivery", "delivered", "completed", "disputed", "refunded",
)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.execute(sa.text("SELECT COUNT(*) FROM payouts")).scalar():
        raise RuntimeError("payouts has rows: migrate them into the ledger by hand before running 0006 (see docs/03-WORKFLOWS.md section 5)")

    with op.batch_alter_table("orders") as b:
        b.add_column(sa.Column("commission_percent", sa.Numeric(5, 2), nullable=False, server_default="0"))
        b.add_column(sa.Column("released_at", T(timezone=True), nullable=True))
    with op.batch_alter_table("payments") as b:
        b.add_column(sa.Column("fee_amount", sa.Numeric(12, 2), nullable=False, server_default="0"))
        b.add_column(sa.Column("items_amount", sa.Numeric(12, 2), nullable=False, server_default="0"))
    op.execute("UPDATE payments SET fee_amount = amount WHERE purpose = 'delivery_fee'")

    with op.batch_alter_table("payouts") as b:
        b.drop_index("ix_payouts_courier_id")
        b.drop_index("ix_payouts_status")
    op.drop_table("payouts")
    op.create_table(
        "payouts",
        sa.Column("payee_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("payee_kind", E("courier", "seller", name="payeekind"), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("status", E("pending", "paid", "failed", name="payoutstatus"), nullable=False),
        sa.Column("method", E(*METHOD, name="paymentmethod"), nullable=False),
        sa.Column("receiver_number_enc", sa.Text(), nullable=False),
        sa.Column("trx_id", sa.String(40), nullable=False),
        sa.Column("paid_by", sa.Uuid(), nullable=False),
        sa.Column("paid_at", T(timezone=True), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
        sa.UniqueConstraint("method", "trx_id"),
    )
    op.create_index("ix_payouts_payee_id", "payouts", ["payee_id"])
    op.create_index("ix_payouts_status", "payouts", ["status"])

    op.create_table(
        "refunds",
        sa.Column("order_id", sa.Uuid(), sa.ForeignKey("orders.id"), nullable=False),
        sa.Column("from_status", E(*ORDER_STATUS, name="orderstatus"), nullable=False),
        sa.Column("status", E("pending_approval", "approved", "paid", "rejected", name="refundstatus"), nullable=False),
        sa.Column("item_refund", sa.Numeric(12, 2), nullable=False),
        sa.Column("fee_bearer", E("buyer", "courier", "seller", "platform", name="feebearer"), nullable=False),
        sa.Column("buyer_amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("requested_by", sa.Uuid(), nullable=True),
        sa.Column("approved_by", sa.Uuid(), nullable=True),
        sa.Column("approved_at", T(timezone=True), nullable=True),
        sa.Column("reject_reason", sa.Text(), nullable=True),
        sa.Column("method", E(*METHOD, name="paymentmethod"), nullable=True),
        sa.Column("receiver_number_enc", sa.Text(), nullable=True),
        sa.Column("trx_id", sa.String(40), nullable=True),
        sa.Column("paid_by", sa.Uuid(), nullable=True),
        sa.Column("paid_at", T(timezone=True), nullable=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
    )
    op.create_index("ix_refunds_order_id", "refunds", ["order_id"])
    op.create_index("ix_refunds_status", "refunds", ["status"])

    op.create_table(
        "ledger_accounts",
        sa.Column("code", sa.String(80), nullable=False, unique=True),
        sa.Column("kind", E(*ACCOUNT_KIND, name="ledgeraccountkind"), nullable=False),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
    )
    op.create_index("ix_ledger_accounts_kind", "ledger_accounts", ["kind"])
    op.create_index("ix_ledger_accounts_owner_id", "ledger_accounts", ["owner_id"])

    op.create_table(
        "ledger_transactions",
        sa.Column("kind", E(*TXN_KIND, name="ledgertxnkind"), nullable=False),
        sa.Column("event_key", sa.String(120), nullable=False, unique=True),
        sa.Column("order_id", sa.Uuid(), sa.ForeignKey("orders.id"), nullable=True),
        sa.Column("payment_id", sa.Uuid(), sa.ForeignKey("payments.id"), nullable=True),
        sa.Column("payout_id", sa.Uuid(), sa.ForeignKey("payouts.id"), nullable=True),
        sa.Column("refund_id", sa.Uuid(), sa.ForeignKey("refunds.id"), nullable=True),
        sa.Column("actor_id", sa.Uuid(), nullable=True),
        sa.Column("memo", sa.String(300), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
    )
    for col in ("kind", "order_id", "payment_id", "payout_id", "refund_id", "created_at"):
        op.create_index(f"ix_ledger_transactions_{col}", "ledger_transactions", [col])

    op.create_table(
        "ledger_entries",
        sa.Column("transaction_id", sa.Uuid(), sa.ForeignKey("ledger_transactions.id"), nullable=False),
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("ledger_accounts.id"), nullable=False),
        sa.Column("debit", sa.Numeric(12, 2), nullable=False),
        sa.Column("credit", sa.Numeric(12, 2), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.CheckConstraint("debit >= 0 AND credit >= 0", name="ck_ledger_entry_non_negative"),
        sa.CheckConstraint("(debit = 0) <> (credit = 0)", name="ck_ledger_entry_one_side"),
    )
    op.create_index("ix_ledger_entries_transaction_id", "ledger_entries", ["transaction_id"])
    op.create_index("ix_ledger_entries_account_id", "ledger_entries", ["account_id"])

    op.create_table(
        "payout_accounts",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("method", E(*METHOD, name="paymentmethod"), nullable=False),
        sa.Column("number_enc", sa.Text(), nullable=False),
        sa.Column("confirmed_at", T(timezone=True), nullable=False),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
    )

    op.create_table(
        "trx_ids",
        sa.Column("method", E(*METHOD, name="paymentmethod"), primary_key=True),
        sa.Column("trx_id", sa.String(40), primary_key=True),
        sa.Column("used_for", sa.String(20), nullable=False),
        sa.Column("ref_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", T(timezone=True), nullable=False),
    )
    op.execute(
        "INSERT INTO trx_ids (method, trx_id, used_for, ref_id, created_at) "
        "SELECT method, trx_id, 'payment', id, created_at FROM payments WHERE trx_id IS NOT NULL"
    )

    op.create_table(
        "idempotency_keys",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("scope", sa.String(60), nullable=False),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("status_code", sa.Integer(), nullable=True),
        sa.Column("response_json", sa.JSON(), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.UniqueConstraint("user_id", "scope", "key"),
    )
    op.create_index("ix_idempotency_keys_user_id", "idempotency_keys", ["user_id"])
    op.create_index("ix_idempotency_keys_created_at", "idempotency_keys", ["created_at"])

    if bind.dialect.name == "postgresql":
        # one statement per execute (asyncpg refuses several in one)
        op.execute(
            "CREATE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ "
            "BEGIN RAISE EXCEPTION 'ledger is append-only (% on %)', TG_OP, TG_TABLE_NAME; END $$"
        )
        for t in ("ledger_entries", "ledger_transactions"):
            op.execute(f"CREATE TRIGGER {t}_append_only BEFORE UPDATE OR DELETE ON {t} FOR EACH ROW EXECUTE FUNCTION ledger_append_only()")


def downgrade() -> None:
    bind = op.get_bind()
    if bind.execute(sa.text("SELECT COUNT(*) FROM ledger_entries")).scalar():
        raise RuntimeError("the ledger has entries: downgrading would destroy the money history")
    if bind.dialect.name == "postgresql":
        for t in ("ledger_entries", "ledger_transactions"):
            op.execute(f"DROP TRIGGER IF EXISTS {t}_append_only ON {t}")
        op.execute("DROP FUNCTION IF EXISTS ledger_append_only()")
    for t in ("idempotency_keys", "trx_ids", "payout_accounts", "ledger_entries", "ledger_transactions", "ledger_accounts", "refunds"):
        op.drop_table(t)
    op.drop_table("payouts")
    op.create_table(
        "payouts",
        sa.Column("order_id", sa.Uuid(), sa.ForeignKey("orders.id"), nullable=False, unique=True),
        sa.Column("courier_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("gross_amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("platform_fee", sa.Numeric(12, 2), nullable=False),
        sa.Column("net_amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("status", E("pending", "paid", "failed", name="payoutstatus"), nullable=False),
        sa.Column("method", E("bkash", "nagad", "cod", "cash_at_pickup", name="paymentmethod"), nullable=True),
        sa.Column("receiver_number_enc", sa.Text(), nullable=True),
        sa.Column("trx_id", sa.String(40), nullable=True),
        sa.Column("paid_by", sa.Uuid(), nullable=True),
        sa.Column("paid_at", T(timezone=True), nullable=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
    )
    op.create_index("ix_payouts_courier_id", "payouts", ["courier_id"])
    op.create_index("ix_payouts_status", "payouts", ["status"])
    with op.batch_alter_table("payments") as b:
        b.drop_column("items_amount")
        b.drop_column("fee_amount")
    with op.batch_alter_table("orders") as b:
        b.drop_column("released_at")
        b.drop_column("commission_percent")
