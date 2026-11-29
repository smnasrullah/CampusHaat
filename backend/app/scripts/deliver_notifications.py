"""Send queued notification emails and browser pushes.

    python -m app.scripts.deliver_notifications          # one pass (cron)
    python -m app.scripts.deliver_notifications --loop   # worker (the `notifier` service in docker-compose.yml)

Safe to run more than one at a time. Prints counts only. Chat message digests are queued, and old records purged, by
the scheduler (scripts/scheduler.py).
"""
import argparse
import asyncio
import logging

from app.core import kv
from app.core.config import get_settings
from app.core.db import SessionLocal
from app.services import notifications

log = logging.getLogger("campushaat.notifier")


async def once() -> dict[str, int]:
    return await notifications.deliver_due(SessionLocal)


async def loop() -> None:
    while True:
        try:
            counts = await once()
            if any(counts.values()):
                log.info("notifications %s", " ".join(f"{k}={v}" for k, v in counts.items() if v))
        except Exception as e:  # noqa: BLE001 - database or Redis restarting: keep running
            log.error("notifier pass failed: %s", type(e).__name__)
        await asyncio.sleep(get_settings().notification_poll_seconds)


async def main(forever: bool) -> None:
    if problems := get_settings().push_problems():
        raise SystemExit("Push misconfigured: " + "; ".join(problems))
    try:
        if forever:
            await loop()
        else:
            print(" ".join(f"{k}={v}" for k, v in (await once()).items()))
    finally:
        await kv.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--loop", action="store_true", help="keep running")
    asyncio.run(main(ap.parse_args().loop))
