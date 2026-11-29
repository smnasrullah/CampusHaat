"""identity hardening: pending registrations, sessions, known devices, recovery requests

- users: email_verified_at, phone_verified_at (accounts created before this stay NULL = never proven),
  totp_pending_secret_enc (authenticator re-enrolment)
- user_sessions is backfilled from existing refresh-token families, so signed-in devices stay signed in.
  Access tokens issued before this migration carry no `sid` and stop working (they live 15 minutes;
  the browser refreshes silently).

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-27
"""
import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("email_verified_at", T(timezone=True), nullable=True))
        batch.add_column(sa.Column("phone_verified_at", T(timezone=True), nullable=True))
        batch.add_column(sa.Column("totp_pending_secret_enc", sa.Text(), nullable=True))

    op.create_table(
        "pending_registrations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("email_enc", sa.Text(), nullable=False),
        sa.Column("email_idx", sa.String(64), nullable=False),
        sa.Column("phone_enc", sa.Text(), nullable=False),
        sa.Column("phone_idx", sa.String(64), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("full_name", sa.String(120), nullable=False),
        sa.Column("profession", sa.Enum("student", "teacher", name="profession", native_enum=False, length=40), nullable=False),
        sa.Column("institution_id", sa.Uuid(), nullable=False),
        sa.Column("department", sa.String(120), nullable=True),
        sa.Column("batch_year", sa.Integer(), nullable=True),
        sa.Column("area_id", sa.Uuid(), nullable=True),
        sa.Column("language", sa.String(5), nullable=False),
        sa.Column("email_token_hash", sa.String(64), nullable=True),
        sa.Column("email_token_expires_at", T(timezone=True), nullable=False),
        sa.Column("email_verified_at", T(timezone=True), nullable=True),
        sa.Column("phone_verified_at", T(timezone=True), nullable=True),
        sa.Column("completed_user_id", sa.Uuid(), nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("expires_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["institution_id"], ["institutions.id"]),
        sa.ForeignKeyConstraint(["area_id"], ["areas.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email_token_hash"),
    )
    op.create_index(op.f("ix_pending_registrations_email_idx"), "pending_registrations", ["email_idx"])
    op.create_index(op.f("ix_pending_registrations_phone_idx"), "pending_registrations", ["phone_idx"])
    op.create_index(op.f("ix_pending_registrations_expires_at"), "pending_registrations", ["expires_at"])

    op.create_table(
        "user_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("device_hash", sa.String(64), nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(255), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("last_seen_at", T(timezone=True), nullable=False),
        sa.Column("revoked_at", T(timezone=True), nullable=True),
        sa.Column("revoked_reason", sa.String(40), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_user_sessions_user_id"), "user_sessions", ["user_id"])
    # one session per existing refresh-token family; a family with no live token becomes a revoked session
    op.execute(
        """
        INSERT INTO user_sessions (id, user_id, ip, user_agent, created_at, last_seen_at, revoked_at, revoked_reason)
        SELECT family_id, user_id, MAX(ip), MAX(user_agent), MIN(created_at), MAX(created_at),
               CASE WHEN SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) = 0 THEN MAX(revoked_at) END,
               CASE WHEN SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) = 0 THEN 'migrated' END
        FROM refresh_tokens GROUP BY family_id, user_id
        """
    )

    op.create_table(
        "known_devices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("device_hash", sa.String(64), nullable=False),
        sa.Column("first_seen_at", T(timezone=True), nullable=False),
        sa.Column("last_seen_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "device_hash"),
    )
    op.create_index(op.f("ix_known_devices_user_id"), "known_devices", ["user_id"])

    op.create_table(
        "recovery_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "status",
            sa.Enum("started", "pending_admin", "approved", "completed", "rejected", "failed", "cancelled", "expired", name="recoverystatus", native_enum=False, length=40),
            nullable=False,
        ),
        sa.Column("email_token_hash", sa.String(64), nullable=True),
        sa.Column("factors", sa.JSON(), nullable=False),
        sa.Column("reviewed_by", sa.Uuid(), nullable=True),
        sa.Column("reviewed_at", T(timezone=True), nullable=True),
        sa.Column("reject_reason", sa.Text(), nullable=True),
        sa.Column("usable_after", T(timezone=True), nullable=True),
        sa.Column("complete_token_hash", sa.String(64), nullable=True),
        sa.Column("cancel_token_hash", sa.String(64), nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(255), nullable=True),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("expires_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email_token_hash"),
        sa.UniqueConstraint("complete_token_hash"),
        sa.UniqueConstraint("cancel_token_hash"),
    )
    op.create_index(op.f("ix_recovery_requests_user_id"), "recovery_requests", ["user_id"])
    op.create_index(op.f("ix_recovery_requests_status"), "recovery_requests", ["status"])
    op.create_index(op.f("ix_recovery_requests_created_at"), "recovery_requests", ["created_at"])


def downgrade() -> None:
    op.drop_table("recovery_requests")
    op.drop_table("known_devices")
    op.drop_table("user_sessions")
    op.drop_table("pending_registrations")
    with op.batch_alter_table("users") as batch:
        batch.drop_column("totp_pending_secret_enc")
        batch.drop_column("phone_verified_at")
        batch.drop_column("email_verified_at")
