"""The timed jobs (run by scripts/scheduler.py). Each one:
- is idempotent: running it again, or on two schedulers at once, changes nothing extra;
- takes no arguments and returns counts only (they are logged, so no ids of people and no PII);
- re-checks state itself, so a late or skipped run is harmless.
"""
from __future__ import annotations

import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import delete

from app.core import events, kv
from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.deps import sweep_expired_kyc
from app.models import IdempotencyKey, WebhookEvent
from app.models.base import utcnow
from app.services import backup, chat, courier, gateway_payments, listings, notifications, order_service, recovery, registration

log = logging.getLogger("campushaat.scheduler")


async def kyc_sweep() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"closed": await sweep_expired_kyc(db)}


async def auto_complete() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"completed": await order_service.auto_complete_delivered(db)}


async def expire_unpaid_orders() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"cancelled": await order_service.expire_unpaid(db)}


async def courier_auto_off() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"switched_off": await courier.switch_off_idle(db)}


async def expire_registrations() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"registrations": await registration.sweep_expired_registrations(db), "recoveries": await recovery.sweep_expired(db)}


async def gateway_poll() -> dict[str, int]:
    async with SessionLocal() as db:
        counts = await gateway_payments.poll(db)
        await db.commit()
        return counts


async def notification_digest() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"digests": await notifications.plan_message_digests(db)}


async def purge() -> dict[str, int]:
    s, now = get_settings(), utcnow()
    async with SessionLocal() as db:
        await notifications.purge_old_deliveries(db)
        keys = await db.execute(delete(IdempotencyKey).where(IdempotencyKey.created_at < now - timedelta(days=s.idempotency_keep_days)))
        hooks = await db.execute(delete(WebhookEvent).where(WebhookEvent.created_at < now - timedelta(days=s.webhook_event_keep_days)))
        await db.commit()
        counts = {"idempotency_keys": keys.rowcount or 0, "webhook_events": hooks.rowcount or 0}
        return counts | {"view_marks": await listings.purge_views(db), "deleted_listings": await listings.purge_deleted(db)}


async def purge_deleted_messages() -> dict[str, int]:
    async with SessionLocal() as db:
        return {"messages": await chat.purge_deleted(db)}


async def database_backup() -> dict[str, int]:
    return await backup.run_daily()


@dataclass(frozen=True)
class Job:
    name: str
    run: Callable[[], Awaitable[dict[str, int]]]
    every_seconds: int | None = None  # None = once a day at BACKUP_HOUR_UTC
    lock_seconds: int = 600  # longer than a run can take; released when it ends


def jobs() -> list[Job]:
    s = get_settings()
    return [
        Job("sweep_expired_kyc", kyc_sweep, 600),
        Job("auto_complete_delivered", auto_complete, 600),
        Job("expire_unpaid_orders", expire_unpaid_orders, 600),
        Job("courier_auto_off", courier_auto_off, 600),
        Job("expire_unverified_registrations", expire_registrations, 3600),
        Job("poll_gateway_payments", gateway_poll, s.gateway_poll_minutes * 60),
        Job("notification_digest", notification_digest, 60),
        Job("purge_old_records", purge, 86400),
        Job("purge_deleted_messages", purge_deleted_messages, 3600),
        Job("database_backup", database_backup, None, s.backup_timeout_seconds + 60),
    ]


async def run(job: Job) -> bool:
    """One logged run. Returns False if it failed. A shared lock keeps a second scheduler from running the same job at
    the same moment (with Redis; correctness does not depend on it)."""
    key = f"lock:job:{job.name}"
    started = time.monotonic()
    try:
        if not await kv.get_kv().set_nx(key, "1", job.lock_seconds):
            log.info("job=%s status=skipped reason=already_running", job.name)
            return True
        try:
            counts = await job.run()
            await events.drain()
        finally:
            await kv.get_kv().delete(key)
    except Exception as e:  # noqa: BLE001 - one failing job must not stop the scheduler
        # the type only: database errors can echo row values. BackupError text is ours (no data).
        detail = f" detail={e}" if isinstance(e, backup.BackupError) else ""
        log.error("job=%s status=failed error=%s%s", job.name, type(e).__name__, detail)
        return False
    summary = " ".join(f"{k}={v}" for k, v in counts.items())
    log.info("job=%s status=ok ms=%d %s", job.name, (time.monotonic() - started) * 1000, summary)
    return True
