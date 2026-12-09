"""The scheduler and the notifier inside the API process (RUN_BACKGROUND_IN_API), for hosts with one web service only
(Render's free plan: infra/hosting-vercel-render.md). The same code as `python -m app.scripts.scheduler` and
`python -m app.scripts.deliver_notifications --loop`, started by the API's lifespan and stopped with it.

Several API workers may each run this: every job holds a Redis lock while it runs (services/scheduled.py `run`), and
notification delivery is safe to run more than once at a time. Without REDIS_URL, run one worker.
While a free instance sleeps nothing runs; on waking, every job runs once (after BACKGROUND_START_DELAY_SECONDS, so
the first visitors are served first), then on its timer. The daily backup checks its off-site copy first.
"""
import asyncio
import logging

from app.core.config import get_settings

log = logging.getLogger("campushaat.background")

_tasks: list[asyncio.Task] = []
_scheduler = None


async def _scheduler_main() -> None:
    global _scheduler
    from app.scripts import scheduler

    await asyncio.sleep(get_settings().background_start_delay_seconds)
    await scheduler.run_all_once()  # catch up after downtime or sleep
    _scheduler = scheduler.build()
    _scheduler.start()
    log.info("background: scheduler running in the API process (%d jobs)", len(_scheduler.get_jobs()))


def start() -> bool:
    """Start both loops when RUN_BACKGROUND_IN_API is on. False when it is off (or already running)."""
    if not get_settings().run_background_in_api or _tasks:
        return False
    from app.scripts import deliver_notifications

    _tasks.append(asyncio.create_task(_scheduler_main(), name="background-scheduler"))
    _tasks.append(asyncio.create_task(deliver_notifications.loop(), name="background-notifier"))
    log.info("background: scheduler and notifier start inside the API")
    return True


def running() -> bool:
    return any(not t.done() for t in _tasks)


async def stop() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
    for t in _tasks:
        t.cancel()
    await asyncio.gather(*_tasks, return_exceptions=True)
    _tasks.clear()
