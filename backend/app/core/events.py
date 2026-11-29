"""Realtime events leave only after the database transaction that caused them has committed.

`queue(db, users, event)` stores the event on the session; a commit publishes it, a rollback forgets it. So a client
can never be told about a message or notification that does not exist (or is not visible yet).
"""
import asyncio
import uuid
from collections.abc import Iterable

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.core import realtime

_KEY = "realtime_events"
_MARKS = "realtime_event_marks"  # savepoint -> how many events were queued when it began
_pending: set[asyncio.Task] = set()


def queue(db: AsyncSession, user_ids: Iterable[uuid.UUID], payload: dict) -> None:
    db.sync_session.info.setdefault(_KEY, []).append((list(user_ids), payload))


async def _publish(items: list[tuple[list[uuid.UUID], dict]]) -> None:
    broker = realtime.get_broker()
    for user_ids, payload in items:  # in order
        await broker.publish(user_ids, payload)


@event.listens_for(Session, "after_transaction_create")
def _after_begin(session: Session, transaction) -> None:
    if transaction.nested:
        session.info.setdefault(_MARKS, {})[transaction] = len(session.info.get(_KEY, ()))


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    if session.in_nested_transaction():
        return  # SQLAlchemy also calls this when a savepoint is released: nothing is committed yet
    session.info.pop(_MARKS, None)
    items = session.info.pop(_KEY, None)
    if items:
        task = asyncio.get_running_loop().create_task(_publish(items))
        _pending.add(task)
        task.add_done_callback(_pending.discard)


@event.listens_for(Session, "after_soft_rollback")
def _after_rollback(session: Session, previous_transaction) -> None:
    if previous_transaction.nested:  # forget only what was queued inside this savepoint
        start = session.info.get(_MARKS, {}).pop(previous_transaction, 0)
        del session.info.get(_KEY, [])[start:]
    elif previous_transaction.parent is None:
        session.info.pop(_KEY, None)
        session.info.pop(_MARKS, None)


async def drain() -> None:
    """Wait for queued publishes. Scripts call this before their event loop ends."""
    if _pending:
        await asyncio.gather(*list(_pending), return_exceptions=True)
