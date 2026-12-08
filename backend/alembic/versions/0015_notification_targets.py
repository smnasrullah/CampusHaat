"""notifications.target_kind / target_id: where a notification leads (Phase 23-0)

A kind of the target registry (services/notification_targets.py) and the entity id, never a URL. Existing rows are
backfilled in batches from their type and payload, with the same rules the web app used to apply in the browser
(lib/notificationLink.ts). The rules are copied here on purpose: a migration must not change if the service does.
A row whose ids are missing or malformed leads home. Also an index for "newest first, a page at a time".

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-08
"""
import uuid

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

BATCH = 1000
_WALLET = {"payout_paid", "payout_account_changed", "earning_released"}
_ADMIN = {"recovery_pending": "admin_recovery", "recovery_cancelled": "admin_recovery", "email_claim_pending": "admin_email_claims"}


def _uuid(v):
    try:
        return uuid.UUID(str(v))
    except (ValueError, TypeError, AttributeError):
        return None


def target_for(type_: str, payload: dict):
    payload = payload if isinstance(payload, dict) else {}
    if type_ in _WALLET:
        return "wallet", None
    if type_ in _ADMIN:
        return _ADMIN[type_], None
    if type_.startswith("kyc_"):
        return "kyc", None
    if type_ in ("role_approved", "role_rejected") and payload.get("role") in ("delivery", "shop"):
        return "console", None
    if type_ == "email_claim_filed":
        return "add_email_method", None
    if type_ == "recovery_approved":
        return "security", None
    if type_ in ("message", "message_request") and (cid := _uuid(payload.get("conversation_id"))):
        return "conversation", cid
    for key, kind in (("order_id", "order"), ("contract_id", "contract"), ("posting_id", "posting")):
        if eid := _uuid(payload.get(key)):
            return kind, eid
    return "home", None


def upgrade() -> None:
    with op.batch_alter_table("notifications") as b:
        b.add_column(sa.Column("target_kind", sa.String(30), nullable=False, server_default="home"))
        b.add_column(sa.Column("target_id", sa.Uuid(), nullable=True))
    op.create_index("ix_notifications_user_id_created_at", "notifications", ["user_id", "created_at"])

    notes = sa.table("notifications", sa.column("id", sa.Uuid()), sa.column("type", sa.String()), sa.column("payload", sa.JSON()),
                     sa.column("target_kind", sa.String()), sa.column("target_id", sa.Uuid()))
    conn = op.get_bind()
    last = None
    while True:  # keyset over id: each batch is a short statement, whatever the table's size
        q = sa.select(notes.c.id, notes.c.type, notes.c.payload).order_by(notes.c.id).limit(BATCH)
        if last is not None:
            q = q.where(notes.c.id > last)
        rows = conn.execute(q).all()
        if not rows:
            break
        for nid, type_, payload in rows:
            kind, tid = target_for(type_ or "", payload or {})
            if kind != "home":
                conn.execute(notes.update().where(notes.c.id == nid).values(target_kind=kind, target_id=tid))
        last = rows[-1][0]


def downgrade() -> None:
    op.drop_index("ix_notifications_user_id_created_at", table_name="notifications")
    with op.batch_alter_table("notifications") as b:
        b.drop_column("target_id")
        b.drop_column("target_kind")
