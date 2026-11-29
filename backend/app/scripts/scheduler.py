"""The scheduler process (the `scheduler` service in docker-compose.yml). Run exactly one.

    python -m app.scripts.scheduler           # every job once at start-up, then on its timer
    python -m app.scripts.scheduler --once    # every job once, then exit (non-zero if any failed)

The jobs are in app/services/scheduled.py. Notifications are SENT by scripts/deliver_notifications.py.
"""
import argparse
import asyncio
import logging
from datetime import UTC

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.core import kv
from app.core.config import get_settings
from app.services import scheduled

log = logging.getLogger("campushaat.scheduler")


def build() -> AsyncIOScheduler:
    sched = AsyncIOScheduler(timezone=UTC, job_defaults={"max_instances": 1, "coalesce": True, "misfire_grace_time": 3600})
    for job in scheduled.jobs():
        if job.every_seconds is None:
            trigger = CronTrigger(hour=get_settings().backup_hour_utc, minute=0, timezone=UTC)
        else:
            trigger = IntervalTrigger(seconds=job.every_seconds, timezone=UTC)
        sched.add_job(scheduled.run, trigger, args=[job], id=job.name, name=job.name)
    return sched


async def run_all_once() -> bool:
    results = [await scheduled.run(job) for job in scheduled.jobs()]
    return all(results)


async def main(once: bool) -> int:
    if problems := get_settings().payment_problems():
        raise SystemExit("Payment gateway misconfigured: " + "; ".join(problems))
    sched = None
    try:
        ok = await run_all_once()  # catch up after downtime, and show in the log that every job runs
        if once:
            return 0 if ok else 1
        sched = build()
        sched.start()
        for job in sched.get_jobs():
            log.info("job=%s next_run=%s", job.id, job.next_run_time.isoformat(timespec="seconds"))
        await asyncio.Event().wait()  # until the process is stopped
        return 0
    finally:
        if sched:
            sched.shutdown(wait=False)
        await kv.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("apscheduler").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # request URLs can carry payment ids
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--once", action="store_true", help="run every job once and exit")
    raise SystemExit(asyncio.run(main(ap.parse_args().once)))
