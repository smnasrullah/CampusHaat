"""contract workspace, invitations, saved searches (Phase 7)

- users.username (optional public handle)
- posting_invites replaces postings.invited_user_ids (existing invitations are carried over)
- saved_searches
- contracts: end / dispute columns; milestones: proposal and payment-record columns
- milestone_submissions, contract_events

Revision ID: 0009
Revises: 0008
Create Date: 2026-11-27
"""
import json
import uuid
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime
PAY_METHODS = ("bkash", "nagad", "bank", "cash")

_postings = sa.table("postings", sa.column("id", sa.Uuid()), sa.column("invited_user_ids", sa.JSON()))
_users = sa.table("users", sa.column("id", sa.Uuid()))
_invites = sa.table(
    "posting_invites", sa.column("id", sa.Uuid()), sa.column("posting_id", sa.Uuid()), sa.column("user_id", sa.Uuid()), sa.column("created_at", T())
)


def _E(*values, name):
    return sa.Enum(*values, name=name, native_enum=False, length=40)


def _carry_invites(bind) -> None:
    known = {row.id for row in bind.execute(sa.select(_users.c.id))}
    for row in bind.execute(sa.select(_postings)).all():
        raw = row.invited_user_ids
        ids = json.loads(raw) if isinstance(raw, str) else (raw or [])
        wanted = set()
        for value in ids:
            try:
                wanted.add(uuid.UUID(str(value)))
            except ValueError:
                continue
        for user_id in sorted(wanted & known):  # ids that point at nobody are dropped
            bind.execute(_invites.insert().values(id=uuid.uuid4(), posting_id=row.id, user_id=user_id, created_at=datetime.now(UTC)))


def upgrade() -> None:
    bind = op.get_bind()
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("username", sa.String(30), nullable=True))
    op.create_index("ix_users_username", "users", ["username"], unique=True)

    op.create_table(
        "posting_invites",
        sa.Column("posting_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("email_idx", sa.String(64), nullable=True),
        sa.Column("email_hint_enc", sa.Text(), nullable=True),
        sa.Column("created_at", T(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["posting_id"], ["postings.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("posting_id", "user_id"),
        sa.UniqueConstraint("posting_id", "email_idx"),
    )
    for column in ("posting_id", "user_id", "email_idx"):
        op.create_index(f"ix_posting_invites_{column}", "posting_invites", [column])
    _carry_invites(bind)
    with op.batch_alter_table("postings") as b:
        b.drop_column("invited_user_ids")

    op.create_table(
        "saved_searches",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("filters", sa.JSON(), nullable=False),
        sa.Column("created_at", T(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "name"),
    )
    op.create_index("ix_saved_searches_user_id", "saved_searches", ["user_id"])

    with op.batch_alter_table("contracts") as b:
        b.add_column(sa.Column("closed_at", T(), nullable=True))
        b.add_column(sa.Column("disputed_at", T(), nullable=True))
        b.add_column(sa.Column("disputed_by", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("dispute_reason", sa.Text(), nullable=True))
        b.add_column(sa.Column("resolution_note", sa.Text(), nullable=True))

    with op.batch_alter_table("milestones") as b:
        b.add_column(sa.Column("description", sa.Text(), nullable=True))
        b.add_column(sa.Column("proposed_by", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("approved_at", T(), nullable=True))
        b.add_column(sa.Column("paid_method", _E(*PAY_METHODS, name="milestonepaymethod"), nullable=True))
        b.add_column(sa.Column("paid_trx_id", sa.String(40), nullable=True))
        b.add_column(sa.Column("paid_at", T(), nullable=True))
        b.add_column(sa.Column("payment_confirmed_at", T(), nullable=True))
    # old statuses (nothing ever created milestones, but never leave a value the code cannot read)
    op.execute("UPDATE milestones SET status = 'pending' WHERE status = 'funded'")
    op.execute("UPDATE milestones SET status = 'approved' WHERE status = 'released'")

    op.create_table(
        "milestone_submissions",
        sa.Column("milestone_id", sa.Uuid(), nullable=False),
        sa.Column("author_id", sa.Uuid(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("created_at", T(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["milestone_id"], ["milestones.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_milestone_submissions_milestone_id", "milestone_submissions", ["milestone_id"])

    op.create_table(
        "contract_events",
        sa.Column("contract_id", sa.Uuid(), nullable=False),
        sa.Column("milestone_id", sa.Uuid(), nullable=True),
        sa.Column("actor_id", sa.Uuid(), nullable=True),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_at", T(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["contract_id"], ["contracts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_contract_events_contract_id", "contract_events", ["contract_id"])


def downgrade() -> None:
    """Email invitations, usernames, saved searches and all contract work records are lost."""
    bind = op.get_bind()
    op.drop_table("contract_events")
    op.drop_table("milestone_submissions")
    op.execute("UPDATE milestones SET status = 'pending' WHERE status IN ('proposed', 'revision_requested', 'cancelled')")
    op.execute("UPDATE milestones SET status = 'approved' WHERE status = 'paid'")
    with op.batch_alter_table("milestones") as b:
        for column in ("payment_confirmed_at", "paid_at", "paid_trx_id", "paid_method", "approved_at", "proposed_by", "description"):
            b.drop_column(column)
    with op.batch_alter_table("contracts") as b:
        for column in ("resolution_note", "dispute_reason", "disputed_by", "disputed_at", "closed_at"):
            b.drop_column(column)
    op.drop_table("saved_searches")

    with op.batch_alter_table("postings") as b:
        b.add_column(sa.Column("invited_user_ids", sa.JSON(), nullable=False, server_default="[]"))
    by_posting: dict[uuid.UUID, list[str]] = {}
    for row in bind.execute(sa.select(_invites.c.posting_id, _invites.c.user_id).where(_invites.c.user_id.is_not(None))):
        by_posting.setdefault(row.posting_id, []).append(str(row.user_id))
    for posting_id, ids in by_posting.items():
        bind.execute(_postings.update().where(_postings.c.id == posting_id).values(invited_user_ids=ids))
    with op.batch_alter_table("postings") as b:
        b.alter_column("invited_user_ids", server_default=None)
    op.drop_table("posting_invites")

    op.drop_index("ix_users_username", table_name="users")
    with op.batch_alter_table("users") as b:
        b.drop_column("username")
