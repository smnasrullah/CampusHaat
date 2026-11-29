"""security audit (Phase 10)

- audit_logs is append-only (PostgreSQL triggers refuse UPDATE, DELETE and TRUNCATE)
- one live (not rejected) NID submission per NID and per account, enforced by partial unique indexes.
  If this fails on existing data, two accounts share an NID: reject one submission in the admin console first.
- transaction ids are removed from order history notes (the seller and courier can read those)

Revision ID: 0010
Revises: 0009
Create Date: 2026-11-28
"""
import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

LIVE = sa.text("status <> 'rejected'")
INDEXES = (("uq_kyc_live_nid", "nid_idx"), ("uq_kyc_live_user", "user_id"))


def upgrade() -> None:
    for name, column in INDEXES:
        op.create_index(name, "kyc_submissions", [column], unique=True, postgresql_where=LIVE, sqlite_where=LIVE)
    for note in ("payment verified", "bkash payment confirmed", "nagad payment confirmed"):
        update = sa.text("UPDATE order_events SET note = :note WHERE note LIKE :pattern")
        op.execute(update.bindparams(note=note, pattern=f"{note} trx=%"))
    if op.get_bind().dialect.name == "postgresql":
        op.execute(
            "CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ "
            "BEGIN RAISE EXCEPTION 'audit_logs is append-only (%)', TG_OP; END $$"
        )
        op.execute("CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only()")
        op.execute("CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only()")


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP TRIGGER IF EXISTS audit_logs_no_truncate ON audit_logs")
        op.execute("DROP TRIGGER IF EXISTS audit_logs_no_change ON audit_logs")
        op.execute("DROP FUNCTION IF EXISTS audit_logs_append_only()")
    for name, _ in INDEXES:
        op.drop_index(name, table_name="kyc_submissions")
