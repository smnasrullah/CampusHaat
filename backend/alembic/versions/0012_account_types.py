"""one account per type: users.account_type replaces user_roles; NID only for delivery and shop

- users.account_type: the highest APPROVED role (admin > delivery > shop > user; none -> user). email/phone are unique
  per (account_type, blind index) instead of globally: the same Gmail/phone may hold one account of each type.
- `user` accounts no longer need an NID: PENDING_KYC -> ACTIVE, kyc_deadline cleared. CLOSED user accounts are only
  reported (the reason for the close is not recorded; an admin decides).
- delivery_profiles / shops get approval_status (+ approved_by/at, reject_reason) from the matching user_roles row.
- kyc_submissions.account_type; one live NID per (account_type, nid_idx).
- pending_registrations: account_type, details_enc; profession / institution_id nullable. profiles.profession nullable.
- user_roles is dropped. Accounts that held several roles are logged, never merged (app/scripts/report_account_types.py).

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-05
"""
import logging
import uuid

import sqlalchemy as sa
from alembic import op

import app.models.base
from app.scripts.report_account_types import collect, lines

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime
LIVE = sa.text("status <> 'rejected'")
log = logging.getLogger("alembic.runtime.migration")


def _status(column: str = "approval_status") -> sa.Column:
    return sa.Column(
        column, sa.Enum("pending", "approved", "rejected", "suspended", name="approvalstatus", native_enum=False, length=40),
        nullable=False, server_default="pending",
    )


def _account_type() -> sa.Column:
    return sa.Column(
        "account_type", sa.Enum("user", "delivery", "shop", "admin", name="accounttype", native_enum=False, length=40),
        nullable=False, server_default="user",
    )


def upgrade() -> None:
    bind = op.get_bind()
    for line in lines(collect(bind)):
        log.warning(line)

    # --- users.account_type from the highest approved role
    with op.batch_alter_table("users") as batch:
        batch.add_column(_account_type())
    for kind in ("shop", "delivery", "admin"):  # ascending priority: a later UPDATE wins
        op.execute(
            sa.text(
                "UPDATE users SET account_type = :kind WHERE id IN (SELECT user_id FROM user_roles WHERE role = :kind AND status = 'approved')"
            ).bindparams(kind=kind)
        )
    op.execute("UPDATE users SET status = 'active', kyc_deadline = NULL WHERE account_type = 'user' AND status = 'pending_kyc'")
    op.execute("UPDATE users SET kyc_deadline = NULL WHERE account_type IN ('user', 'admin')")

    # --- per-type uniqueness of email / phone
    op.drop_index("ix_users_email_idx", table_name="users")
    op.drop_index("ix_users_phone_idx", table_name="users")
    op.create_index("ix_users_email_idx", "users", ["email_idx"])
    op.create_index("ix_users_phone_idx", "users", ["phone_idx"])
    op.create_index("ix_users_account_type", "users", ["account_type"])
    op.create_index("uq_users_type_email", "users", ["account_type", "email_idx"], unique=True)
    op.create_index("uq_users_type_phone", "users", ["account_type", "phone_idx"], unique=True)

    # --- approval lives on the type's own table
    for table, owner in (("delivery_profiles", "user_id"), ("shops", "owner_id")):
        role = "delivery" if table == "delivery_profiles" else "shop"
        with op.batch_alter_table(table) as batch:
            batch.add_column(_status())
            batch.add_column(sa.Column("approved_by", sa.Uuid(), nullable=True))
            batch.add_column(sa.Column("approved_at", T(timezone=True), nullable=True))
            batch.add_column(sa.Column("reject_reason", sa.Text(), nullable=True))
        pick = f"FROM user_roles r WHERE r.user_id = {table}.{owner} AND r.role = '{role}'"  # loop constants only
        sql = (
            f"UPDATE {table} SET approval_status = (SELECT r.status {pick}), approved_by = (SELECT r.approved_by {pick}),"  # noqa: S608
            f" approved_at = (SELECT r.approved_at {pick}) WHERE EXISTS (SELECT 1 {pick})"
        )
        op.execute(sql)
        op.create_index(f"ix_{table}_approval_status", table, ["approval_status"])

    # --- NID unique per type
    with op.batch_alter_table("kyc_submissions") as batch:
        batch.add_column(_account_type())
    op.execute("UPDATE kyc_submissions SET account_type = (SELECT u.account_type FROM users u WHERE u.id = kyc_submissions.user_id)")
    op.drop_index("uq_kyc_live_nid", table_name="kyc_submissions")
    op.create_index("uq_kyc_live_type_nid", "kyc_submissions", ["account_type", "nid_idx"], unique=True, postgresql_where=LIVE, sqlite_where=LIVE)

    # --- sign-ups of every type
    with op.batch_alter_table("pending_registrations") as batch:
        batch.add_column(_account_type())
        batch.add_column(sa.Column("details_enc", sa.Text(), nullable=True))
        batch.alter_column("profession", existing_type=sa.String(40), nullable=True)
        batch.alter_column("institution_id", existing_type=sa.Uuid(), nullable=True)
    with op.batch_alter_table("profiles") as batch:
        batch.alter_column("profession", existing_type=sa.String(40), nullable=True)

    op.drop_table("user_roles")


def downgrade() -> None:
    bind = op.get_bind()
    dup = bind.execute(sa.text(
        "SELECT COUNT(*) FROM (SELECT email_idx FROM users GROUP BY email_idx HAVING COUNT(*) > 1"
        " UNION ALL SELECT phone_idx FROM users GROUP BY phone_idx HAVING COUNT(*) > 1) d"
    )).scalar_one()
    if dup:
        raise RuntimeError(f"cannot downgrade 0012: {dup} email/phone values are held by accounts of several types")

    op.create_table(
        "user_roles",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.Enum("user", "delivery", "shop", "admin", name="role", native_enum=False, length=40), nullable=False),
        sa.Column("status", sa.Enum("pending", "approved", "rejected", "suspended", name="rolestatus", native_enum=False, length=40), nullable=False),
        sa.Column("approved_by", sa.Uuid(), nullable=True),
        sa.Column("approved_at", T(timezone=True), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.Column("updated_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "role"),
    )
    op.create_index("ix_user_roles_user_id", "user_roles", ["user_id"])
    roles = sa.table(
        "user_roles", sa.column("id", sa.Uuid()), sa.column("user_id", sa.Uuid()), sa.column("role", sa.String()),
        sa.column("status", sa.String()), sa.column("approved_by", sa.Uuid()), sa.column("approved_at", T(timezone=True)),
        sa.column("created_at", T(timezone=True)), sa.column("updated_at", T(timezone=True)),
    )
    from app.models.base import utcnow

    now = utcnow()
    rows = bind.execute(sa.text(
        "SELECT u.id, u.account_type, COALESCE(d.approval_status, s.approval_status), COALESCE(d.approved_by, s.approved_by),"
        " COALESCE(d.approved_at, s.approved_at) FROM users u LEFT JOIN delivery_profiles d ON d.user_id = u.id"
        " LEFT JOIN shops s ON s.owner_id = u.id"
    )).fetchall()
    for uid, kind, status, by, at in rows:
        uid = uuid.UUID(str(uid)) if not isinstance(uid, uuid.UUID) else uid
        if by is not None and not isinstance(by, uuid.UUID):
            by = uuid.UUID(str(by))
        if isinstance(at, str):
            from datetime import UTC, datetime

            at = datetime.fromisoformat(at)
            at = at if at.tzinfo else at.replace(tzinfo=UTC)
        if kind != "admin":
            op.execute(roles.insert().values(id=uuid.uuid4(), user_id=uid, role="user", status="approved", created_at=now, updated_at=now))
        if kind != "user":
            op.execute(roles.insert().values(
                id=uuid.uuid4(), user_id=uid, role=kind, status=status or "approved", approved_by=by, approved_at=at, created_at=now, updated_at=now,
            ))

    # profession / institution stay nullable: tightening them again would need invented values
    with op.batch_alter_table("pending_registrations") as batch:
        batch.drop_column("details_enc")
        batch.drop_column("account_type")

    op.drop_index("uq_kyc_live_type_nid", table_name="kyc_submissions")
    op.create_index("uq_kyc_live_nid", "kyc_submissions", ["nid_idx"], unique=True, postgresql_where=LIVE, sqlite_where=LIVE)
    with op.batch_alter_table("kyc_submissions") as batch:
        batch.drop_column("account_type")

    for table in ("delivery_profiles", "shops"):
        op.drop_index(f"ix_{table}_approval_status", table_name=table)
        with op.batch_alter_table(table) as batch:
            for col in ("reject_reason", "approved_at", "approved_by", "approval_status"):
                batch.drop_column(col)

    for name in ("uq_users_type_phone", "uq_users_type_email", "ix_users_account_type", "ix_users_phone_idx", "ix_users_email_idx"):
        op.drop_index(name, table_name="users")
    op.create_index("ix_users_email_idx", "users", ["email_idx"], unique=True)
    op.create_index("ix_users_phone_idx", "users", ["phone_idx"], unique=True)
    with op.batch_alter_table("users") as batch:
        batch.drop_column("account_type")
