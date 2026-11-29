"""pluggable verification: methods, email one-time codes, email claims; PENDING_2FA -> PENDING_VERIFY

- users.status 'pending_2fa' is renamed 'pending_verify' (0001 created accountstatus as VARCHAR(40) without a
  CHECK constraint, so only the data changes).
- user_verification_methods: every user with a confirmed authenticator gets a 'totp' row (enrolled_at =
  totp_confirmed_at) and users.verified_via = 'totp'. users.totp_* columns stay: TOTP keeps using them.
- email_otps, email_claims: new tables. pending_registrations and recovery_requests get the new nullable columns.

Revision ID: 0011
Revises: 0010
Create Date: 2026-11-30
"""
import uuid

import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    op.create_table(
        "user_verification_methods",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("method", sa.String(20), nullable=False),
        sa.Column("enrolled_at", T(timezone=True), nullable=False),
        sa.Column("last_used_at", T(timezone=True), nullable=True),
        sa.Column("disabled_at", T(timezone=True), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "method"),
    )
    op.create_index("ix_user_verification_methods_user_id", "user_verification_methods", ["user_id"])

    op.create_table(
        "email_otps",
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("pending_registration_id", sa.Uuid(), nullable=True),
        sa.Column("subject_idx", sa.String(64), nullable=False),
        sa.Column("purpose", sa.String(20), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", T(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("consumed_at", T(timezone=True), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.CheckConstraint("(user_id IS NULL) <> (pending_registration_id IS NULL)", name="ck_email_otps_one_subject"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["pending_registration_id"], ["pending_registrations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_email_otps_user_id", "email_otps", ["user_id"])
    op.create_index("ix_email_otps_pending_registration_id", "email_otps", ["pending_registration_id"])
    op.create_index("ix_email_otps_subject_purpose", "email_otps", ["subject_idx", "purpose"])

    op.create_table(
        "email_claims",
        sa.Column("email_idx", sa.String(64), nullable=False),
        sa.Column("email_enc", sa.Text(), nullable=False),
        sa.Column("target_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "status", sa.Enum("pending_admin", "approved", "rejected", name="emailclaimstatus", native_enum=False, length=40),
            nullable=False,
        ),
        sa.Column("reviewed_by", sa.Uuid(), nullable=True),
        sa.Column("reviewed_at", T(timezone=True), nullable=True),
        sa.Column("reject_reason", sa.Text(), nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["target_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_email_claims_email_idx", "email_claims", ["email_idx"])
    op.create_index("ix_email_claims_target_user_id", "email_claims", ["target_user_id"])
    op.create_index("ix_email_claims_status", "email_claims", ["status"])

    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("verified_via", sa.String(20), nullable=True))
    with op.batch_alter_table("pending_registrations") as batch:
        batch.add_column(sa.Column("totp_secret_enc", sa.Text(), nullable=True))
        batch.add_column(sa.Column("verify_method", sa.String(20), nullable=True))
    with op.batch_alter_table("recovery_requests") as batch:
        batch.add_column(sa.Column("requester_token_hash", sa.String(64), nullable=True))
        batch.create_unique_constraint("uq_recovery_requests_requester_token_hash", ["requester_token_hash"])

    # data: rename the status, backfill one 'totp' method row per confirmed authenticator
    op.execute("UPDATE users SET status = 'pending_verify' WHERE status = 'pending_2fa'")
    bind = op.get_bind()
    confirmed = bind.execute(sa.text("SELECT id, totp_confirmed_at FROM users WHERE totp_confirmed_at IS NOT NULL")).fetchall()
    methods = sa.table(
        "user_verification_methods",
        sa.column("id", sa.Uuid()), sa.column("user_id", sa.Uuid()), sa.column("method", sa.String()),
        sa.column("enrolled_at", T(timezone=True)),
    )
    users = sa.table("users", sa.column("id", sa.Uuid()), sa.column("verified_via", sa.String()))
    for user_id, confirmed_at in confirmed:
        if isinstance(user_id, str):  # SQLite hands back the stored text
            user_id = uuid.UUID(user_id)
        op.execute(methods.insert().values(id=uuid.uuid4(), user_id=user_id, method="totp", enrolled_at=_aware(confirmed_at)))
        op.execute(users.update().where(users.c.id == user_id).values(verified_via="totp"))


def _aware(value):
    """SQLite returns the stored datetime as text; PostgreSQL as a datetime. The column type wants an aware datetime."""
    from datetime import UTC, datetime

    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def downgrade() -> None:
    op.execute("UPDATE users SET status = 'pending_2fa' WHERE status = 'pending_verify'")
    with op.batch_alter_table("recovery_requests") as batch:
        batch.drop_constraint("uq_recovery_requests_requester_token_hash", type_="unique")
        batch.drop_column("requester_token_hash")
    with op.batch_alter_table("pending_registrations") as batch:
        batch.drop_column("verify_method")
        batch.drop_column("totp_secret_enc")
    with op.batch_alter_table("users") as batch:
        batch.drop_column("verified_via")
    op.drop_table("email_claims")
    op.drop_table("email_otps")
    op.drop_table("user_verification_methods")
