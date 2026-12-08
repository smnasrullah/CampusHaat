"""The timed jobs: each does its work once, running it again changes nothing, and every run is logged."""
import logging
from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.models import (
    AuditLog,
    DeliveryOffer,
    IdempotencyKey,
    LedgerTransaction,
    Listing,
    Notification,
    NotificationDelivery,
    Order,
    OrderEvent,
    PendingRegistration,
    RecoveryRequest,
    User,
    WebhookEvent,
)
from app.models.base import utcnow
from app.models.enums import AccountStatus, OfferStatus, OrderStatus, PaymentMethod, RecoveryStatus
from app.scripts import scheduler
from app.services import backup, scheduled
from tests import helpers as h
from tests import money_flow as mf


async def total(model, *where) -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(model).where(*where))).scalar_one()


async def age_events(order_id: str, hours: int) -> None:
    async with SessionLocal() as db:
        for e in (await db.execute(select(OrderEvent))).scalars():
            if str(e.order_id) == order_id:
                e.created_at = utcnow() - timedelta(hours=hours)
        await db.commit()


async def twice(job, first: dict, again: dict) -> None:
    assert await job() == first
    assert await job() == again


# ------------------------------------------------------------------ accounts
async def test_kyc_sweep_closes_once_and_spares_the_waiting(client, totp_clock):
    late, waiting, in_time = [await h.register(client, totp_clock, account_type="delivery") for _ in range(3)]
    await h.register(client, totp_clock)  # a user account: never swept, it needs no NID
    assert (await h.submit_kyc(client, waiting, "1990000000001")).status_code == 201
    async with SessionLocal() as db:
        for u in (await db.execute(select(User))).scalars():
            if str(u.id) != in_time["id"]:
                u.kyc_deadline = utcnow() - timedelta(minutes=1)
        await db.commit()
    await twice(scheduled.kyc_sweep, {"closed": 1}, {"closed": 0})
    assert await total(User, User.status == AccountStatus.CLOSED) == 1
    assert await total(AuditLog, AuditLog.action == "account.auto_closed_kyc_expired") == 1


async def test_expired_registrations_and_recoveries(client, totp_clock):
    await h.start_registration(client, "never@example.com", "01712000001")
    await h.start_registration(client, "fresh@example.com", "01712000002")
    u = await h.register(client, totp_clock)
    async with SessionLocal() as db:
        rows = (await db.execute(select(PendingRegistration).order_by(PendingRegistration.created_at))).scalars().all()
        rows[0].expires_at = utcnow() - timedelta(minutes=1)
        user = (await db.execute(select(User))).scalar_one()
        assert str(user.id) == u["id"]
        for expires, token in ((utcnow() - timedelta(minutes=1), "a" * 64), (utcnow() + timedelta(hours=1), "b" * 64)):
            db.add(RecoveryRequest(user_id=user.id, status=RecoveryStatus.STARTED, email_token_hash=token, expires_at=expires, created_at=utcnow()))
        await db.commit()
    pending = await total(PendingRegistration)
    await twice(scheduled.expire_registrations, {"registrations": 1, "recoveries": 1}, {"registrations": 0, "recoveries": 0})
    assert await total(PendingRegistration) == pending - 1
    assert await total(RecoveryRequest, RecoveryRequest.status == RecoveryStatus.STARTED) == 1


# ------------------------------------------------------------------ orders
async def test_unpaid_order_expires_once_and_returns_the_stock(client, totp_clock):
    w = await mf.world(client, totp_clock)
    oid = await mf.awaiting_payment(client, w)
    async with SessionLocal() as db:
        reserved = (await db.execute(select(Listing.quantity))).scalar_one()
    await twice(scheduled.expire_unpaid_orders, {"cancelled": 0}, {"cancelled": 0})  # still inside the window
    await age_events(oid, 25)
    await twice(scheduled.expire_unpaid_orders, {"cancelled": 1}, {"cancelled": 0})
    async with SessionLocal() as db:
        assert (await db.execute(select(Order.status))).scalar_one() == OrderStatus.CANCELLED
        assert (await db.execute(select(Listing.quantity))).scalar_one() == reserved + 1
        assert (await db.execute(select(DeliveryOffer.status))).scalar_one() == OfferStatus.EXPIRED
    assert await total(LedgerTransaction) == 0


async def test_order_with_a_payment_being_checked_is_not_expired(client, totp_clock):
    w = await mf.world(client, totp_clock)
    oid = await mf.awaiting_payment(client, w)
    await mf.submit_payment(client, w, oid)
    await age_events(oid, 500)
    await twice(scheduled.expire_unpaid_orders, {"cancelled": 0}, {"cancelled": 0})


async def test_auto_complete_releases_money_once(client, totp_clock):
    w = await mf.world(client, totp_clock)
    oid, _ = await mf.delivered(client, w)
    await twice(scheduled.auto_complete, {"completed": 0}, {"completed": 0})
    async with SessionLocal() as db:
        o = (await db.execute(select(Order))).scalar_one()
        assert str(o.id) == oid
        o.delivered_at = utcnow() - timedelta(hours=73)
        await db.commit()
    await twice(scheduled.auto_complete, {"completed": 1}, {"completed": 0})
    assert await total(LedgerTransaction, LedgerTransaction.event_key == f"settle:{oid}") == 1
    assert await total(Order, Order.status == OrderStatus.COMPLETED) == 1


# ------------------------------------------------------------------ the rest
async def test_digest_and_purge_are_idempotent(client, totp_clock):
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    conv = (await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"], "first_message": "Hello there"})).json()["id"]
    await client.post(f"/conversations/{conv}/request/accept", headers=b["headers"])  # a pending request gets no digest
    async with SessionLocal() as db:
        from app.models import Message

        for msg in (await db.execute(select(Message))).scalars():
            msg.created_at = utcnow() - timedelta(hours=1)
        old = utcnow() - timedelta(days=120)
        db.add(IdempotencyKey(user_id=(await db.execute(select(User.id).limit(1))).scalar_one(), scope="s", key="old-key-1234", request_hash="x", created_at=old))
        db.add(IdempotencyKey(user_id=(await db.execute(select(User.id).limit(1))).scalar_one(), scope="s", key="new-key-1234", request_hash="x"))
        db.add(WebhookEvent(provider=PaymentMethod.BKASH, message_id="old", kind="Notification", outcome="x", created_at=old))
        await db.commit()
    await twice(scheduled.notification_digest, {"digests": 2}, {"digests": 0})  # one email + one push
    assert await total(NotificationDelivery, NotificationDelivery.kind == "message_digest") == 2
    none = {"view_marks": 0, "deleted_listings": 0}
    await twice(scheduled.purge, {"idempotency_keys": 1, "webhook_events": 1} | none, {"idempotency_keys": 0, "webhook_events": 0} | none)
    assert await total(IdempotencyKey) == 1
    assert await total(Notification) >= 1


async def test_backup_writes_one_file_a_day_and_prunes(settings, tmp_path, monkeypatch):
    url = "postgresql+asyncpg://app:s%40cret@db:5432/campushaat"
    settings(database_url=url, backup_dir=str(tmp_path), backup_keep_days=3)
    argv, env = backup.command(url, tmp_path / "x")
    assert env == {"PGPASSWORD": "s@cret"} and "s@cret" not in " ".join(argv) and argv[0] == "pg_dump" and argv[-1] == "campushaat"
    calls = []

    def fake(database_url, target: Path, timeout):
        calls.append(target)
        target.write_bytes(b"PGDMP")

    monkeypatch.setattr(backup, "_dump", fake)
    (tmp_path / "campushaat-20000101.dump").write_bytes(b"old")
    (tmp_path / "unrelated.txt").write_bytes(b"keep")
    await twice(backup.run_daily, {"created": 1, "pruned": 1}, {"created": 0, "pruned": 0})
    today = f"campushaat-{utcnow():%Y%m%d}.dump"
    assert sorted(p.name for p in tmp_path.iterdir()) == [today, "unrelated.txt"] and len(calls) == 1


async def test_failed_backup_leaves_no_file(settings, tmp_path, monkeypatch):
    settings(database_url="postgresql+asyncpg://a:b@db/c", backup_dir=str(tmp_path))

    def boom(database_url, target: Path, timeout):
        target.write_bytes(b"half")
        raise backup.BackupError("pg_dump failed (1): connection refused")

    monkeypatch.setattr(backup, "_dump", boom)
    with pytest.raises(backup.BackupError):
        await backup.run_daily()
    assert list(tmp_path.iterdir()) == []


# ------------------------------------------------------------------ runner
async def test_every_job_runs_twice_and_is_logged(caplog, settings, tmp_path, monkeypatch):
    settings(backup_dir=str(tmp_path))
    monkeypatch.setattr(backup, "_dump", lambda url, target, timeout: target.write_bytes(b"PGDMP"))  # no pg_dump needed here
    caplog.set_level(logging.INFO, logger="campushaat.scheduler")
    assert await scheduler.run_all_once() and await scheduler.run_all_once()
    names = [j.name for j in scheduled.jobs()]
    assert {"sweep_expired_kyc", "auto_complete_delivered", "expire_unpaid_orders", "expire_unverified_registrations", "notification_digest", "database_backup"} <= set(names)
    for name in names:
        assert sum(f"job={name} status=ok" in r.getMessage() for r in caplog.records) == 2, name
    assert {j.id for j in scheduler.build().get_jobs()} == set(names)


async def test_a_failing_job_is_logged_without_details_and_releases_its_lock(caplog):
    async def boom():
        raise ValueError("user01712345678@example.com")

    job = scheduled.Job("boom", boom, 60)
    assert await scheduled.run(job) is False and await scheduled.run(job) is False  # not "already running"
    assert "job=boom status=failed error=ValueError" in caplog.text and "01712345678" not in caplog.text


async def test_a_job_already_running_elsewhere_is_skipped(caplog):
    from app.core import kv

    caplog.set_level(logging.INFO, logger="campushaat.scheduler")
    ran = []

    async def work():
        ran.append(1)
        return {}

    await kv.get_kv().set_nx("lock:job:w", "1", 60)
    assert await scheduled.run(scheduled.Job("w", work, 60)) and not ran
    assert "status=skipped" in caplog.text
