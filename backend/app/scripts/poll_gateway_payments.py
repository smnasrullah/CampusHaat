"""Settle open provider checkouts (safety net for lost redirects and webhooks).

    python -m app.scripts.poll_gateway_payments

Run every few minutes from cron until the Phase 7 scheduler takes it over. Safe to run concurrently: each payment
is row-locked (PostgreSQL) and settled at most once. Prints counts only.
"""
import asyncio

from app.core import events, kv, realtime
from app.core.db import SessionLocal
from app.services import gateway_payments


async def main() -> None:
    async with SessionLocal() as db:
        counts = await gateway_payments.poll(db)
        await db.commit()
    await events.drain()  # tell open chats about the order change
    await realtime.close()
    await kv.close()
    print(" ".join(f"{k}={v}" for k, v in counts.items()))


if __name__ == "__main__":
    asyncio.run(main())
