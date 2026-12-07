"""messenger: chat bodies encrypted at rest, message requests, support chats, ticks, replies, edits, multi-message reports

- conversation_keys: one AES-256 data key per conversation, wrapped by MESSAGE_MASTER_KEYS (core/msgcrypto.py).
- messages: body -> body_ct + nonce + cipher + key_version (AES-256-GCM, AAD = conversation + message + sender);
  seq (monotonic per conversation), client_msg_id (retry key), reply_to_id, sent_as_admin, edited_at, deleted_at,
  purged_at. Existing rows are numbered by (created_at, id) and encrypted here; the plaintext column is dropped.
  Existing chat attachments stay plaintext files (development data only: there is no production data); new ones are
  encrypted. The downgrade decrypts back into `body`.
- conversations: created_by, request_state (none|pending|accepted|declined), requested_by, request_decided_at, last_seq.
- conversation_members: last_delivered_seq, last_read_seq (ticks), muted_until.
- message_revisions (text before an edit), report_messages (the messages a report covers; old message reports copied).
- users: chat_read_receipts, chat_show_online.

Needs MESSAGE_MASTER_KEYS (or the development default outside production) to encrypt existing rows.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-06
"""
import uuid

import sqlalchemy as sa
from alembic import op

import app.models.base

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None

T = app.models.base.UTCDateTime


def _uuid(v) -> uuid.UUID | None:
    if v is None or isinstance(v, uuid.UUID):
        return v
    return uuid.UUID(str(v))


def _pg() -> bool:
    return op.get_bind().dialect.name == "postgresql"


def upgrade() -> None:
    from app.core import msgcrypto

    bind = op.get_bind()

    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("chat_read_receipts", sa.Boolean(), nullable=False, server_default=sa.true()))
        batch.add_column(sa.Column("chat_show_online", sa.Boolean(), nullable=False, server_default=sa.true()))

    with op.batch_alter_table("conversations") as batch:
        batch.add_column(sa.Column("created_by", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column(
            "request_state", sa.Enum("none", "pending", "accepted", "declined", name="requeststate", native_enum=False, length=40),
            nullable=False, server_default="none",
        ))
        batch.add_column(sa.Column("requested_by", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column("request_decided_at", T(timezone=True), nullable=True))
        batch.add_column(sa.Column("last_seq", sa.BigInteger(), nullable=False, server_default="0"))

    with op.batch_alter_table("conversation_members") as batch:
        batch.add_column(sa.Column("last_delivered_seq", sa.BigInteger(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("last_read_seq", sa.BigInteger(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("muted_until", T(timezone=True), nullable=True))

    op.create_table(
        "conversation_keys",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("wrapped_dek", sa.Text(), nullable=False),
        sa.Column("kek_id", sa.String(16), nullable=False),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("conversation_id", "version"),
    )
    op.create_index("ix_conversation_keys_conversation_id", "conversation_keys", ["conversation_id"])
    op.create_index("ix_conversation_keys_kek_id", "conversation_keys", ["kek_id"])

    with op.batch_alter_table("messages") as batch:
        batch.add_column(sa.Column("sent_as_admin", sa.Boolean(), nullable=False, server_default=sa.false()))
        batch.add_column(sa.Column("seq", sa.BigInteger(), nullable=True))
        batch.add_column(sa.Column("client_msg_id", sa.String(64), nullable=True))
        batch.add_column(sa.Column("reply_to_id", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column("body_ct", sa.LargeBinary(), nullable=True))
        batch.add_column(sa.Column("nonce", sa.LargeBinary(), nullable=True))
        batch.add_column(sa.Column("cipher", sa.String(20), nullable=False, server_default=msgcrypto.CIPHER))
        batch.add_column(sa.Column("key_version", sa.Integer(), nullable=False, server_default="1"))
        batch.add_column(sa.Column("edited_at", T(timezone=True), nullable=True))
        batch.add_column(sa.Column("deleted_at", T(timezone=True), nullable=True))
        batch.add_column(sa.Column("purged_at", T(timezone=True), nullable=True))

    # --- number and encrypt what exists (system messages are final: the trigger is paused for this one rewrite)
    if _pg():
        op.execute("ALTER TABLE messages DISABLE TRIGGER messages_system_final")
    from app.models.base import utcnow

    w = msgcrypto.wrapper()
    now = utcnow()
    keys = sa.table(
        "conversation_keys", sa.column("id", sa.Uuid()), sa.column("conversation_id", sa.Uuid()), sa.column("version", sa.Integer()),
        sa.column("wrapped_dek", sa.Text()), sa.column("kek_id", sa.String()), sa.column("created_at", T(timezone=True)),
    )
    msgs = sa.table("messages", sa.column("id", sa.Uuid()), sa.column("seq", sa.BigInteger()), sa.column("body_ct", sa.LargeBinary()), sa.column("nonce", sa.LargeBinary()))
    convs = sa.table("conversations", sa.column("id", sa.Uuid()), sa.column("last_seq", sa.BigInteger()))
    for (raw_cid,) in bind.execute(sa.text("SELECT id FROM conversations")).fetchall():
        cid = _uuid(raw_cid)
        dek = msgcrypto.new_dek()
        bind.execute(keys.insert().values(id=uuid.uuid4(), conversation_id=cid, version=1, wrapped_dek=w.wrap(dek), kek_id=w.kek_id, created_at=now))
        rows = bind.execute(
            sa.text("SELECT id, sender_id, body FROM messages WHERE conversation_id = :c ORDER BY created_at, id"), {"c": raw_cid}
        ).fetchall()
        for seq, (raw_mid, raw_sender, body) in enumerate(rows, start=1):
            mid = _uuid(raw_mid)
            nonce, ct = msgcrypto.encrypt(dek, (body or "").encode(), msgcrypto.message_aad(cid, mid, _uuid(raw_sender)))
            bind.execute(msgs.update().where(msgs.c.id == mid).values(seq=seq, body_ct=ct, nonce=nonce))
        bind.execute(convs.update().where(convs.c.id == cid).values(last_seq=len(rows)))
    if _pg():
        op.execute("ALTER TABLE messages ENABLE TRIGGER messages_system_final")

    with op.batch_alter_table("messages") as batch:
        batch.alter_column("seq", existing_type=sa.BigInteger(), nullable=False)
        batch.drop_column("body")
        batch.create_unique_constraint("uq_messages_conversation_seq", ["conversation_id", "seq"])
        batch.create_unique_constraint("uq_messages_sender_client_id", ["sender_id", "client_msg_id"])
        batch.create_foreign_key("fk_messages_reply_to_id_messages", "messages", ["reply_to_id"], ["id"], ondelete="SET NULL")
    op.create_index("ix_messages_deleted_at", "messages", ["deleted_at"])

    op.create_table(
        "message_revisions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("message_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("body_ct", sa.LargeBinary(), nullable=False),
        sa.Column("nonce", sa.LargeBinary(), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("created_at", T(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_message_revisions_message_id", "message_revisions", ["message_id"])

    op.create_table(
        "report_messages",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("message_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["report_id"], ["reports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("report_id", "message_id"),
    )
    op.create_index("ix_report_messages_report_id", "report_messages", ["report_id"])
    op.create_index("ix_report_messages_message_id", "report_messages", ["message_id"])
    rm = sa.table("report_messages", sa.column("id", sa.Uuid()), sa.column("report_id", sa.Uuid()), sa.column("message_id", sa.Uuid()))
    old = bind.execute(sa.text(
        "SELECT r.id, r.target_id FROM reports r JOIN messages m ON m.id = r.target_id WHERE r.target_type = 'message'"
    )).fetchall()
    for rid, mid in old:
        bind.execute(rm.insert().values(id=uuid.uuid4(), report_id=_uuid(rid), message_id=_uuid(mid)))


def downgrade() -> None:
    from app.core import msgcrypto

    bind = op.get_bind()
    op.drop_index("ix_report_messages_message_id", table_name="report_messages")
    op.drop_index("ix_report_messages_report_id", table_name="report_messages")
    op.drop_table("report_messages")
    op.drop_index("ix_message_revisions_message_id", table_name="message_revisions")
    op.drop_table("message_revisions")

    with op.batch_alter_table("messages") as batch:
        batch.add_column(sa.Column("body", sa.Text(), nullable=True))
    if _pg():
        op.execute("ALTER TABLE messages DISABLE TRIGGER messages_system_final")
    w = msgcrypto.wrapper()
    deks = {(_uuid(c), v): w.unwrap(k) for c, v, k in bind.execute(sa.text("SELECT conversation_id, version, wrapped_dek FROM conversation_keys")).fetchall()}
    msgs = sa.table("messages", sa.column("id", sa.Uuid()), sa.column("body", sa.Text()))
    rows = bind.execute(sa.text("SELECT id, conversation_id, sender_id, body_ct, nonce, key_version FROM messages")).fetchall()
    for raw_mid, raw_cid, raw_sender, ct, nonce, version in rows:
        mid, cid = _uuid(raw_mid), _uuid(raw_cid)
        text = ""
        if ct is not None:
            text = msgcrypto.decrypt(deks[(cid, version)], bytes(nonce), bytes(ct), msgcrypto.message_aad(cid, mid, _uuid(raw_sender))).decode()
        bind.execute(msgs.update().where(msgs.c.id == mid).values(body=text))
    if _pg():
        op.execute("ALTER TABLE messages ENABLE TRIGGER messages_system_final")

    op.drop_index("ix_messages_deleted_at", table_name="messages")
    with op.batch_alter_table("messages") as batch:
        batch.alter_column("body", existing_type=sa.Text(), nullable=False)
        batch.drop_constraint("fk_messages_reply_to_id_messages", type_="foreignkey")
        batch.drop_constraint("uq_messages_sender_client_id", type_="unique")
        batch.drop_constraint("uq_messages_conversation_seq", type_="unique")
        for col in ("purged_at", "deleted_at", "edited_at", "key_version", "cipher", "nonce", "body_ct", "reply_to_id", "client_msg_id", "seq", "sent_as_admin"):
            batch.drop_column(col)

    op.drop_index("ix_conversation_keys_kek_id", table_name="conversation_keys")
    op.drop_index("ix_conversation_keys_conversation_id", table_name="conversation_keys")
    op.drop_table("conversation_keys")
    with op.batch_alter_table("conversation_members") as batch:
        for col in ("muted_until", "last_read_seq", "last_delivered_seq"):
            batch.drop_column(col)
    with op.batch_alter_table("conversations") as batch:
        for col in ("last_seq", "request_decided_at", "requested_by", "request_state", "created_by"):
            batch.drop_column(col)
    with op.batch_alter_table("users") as batch:
        batch.drop_column("chat_show_online")
        batch.drop_column("chat_read_receipts")
