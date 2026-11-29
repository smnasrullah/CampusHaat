"""Browser push (Web Push, RFC 8030/8291/8292) through pywebpush.

Backends (PUSH_BACKEND): disabled | memory (tests: appended to `outbox`) | webpush.
Never log the endpoint (it is a capability URL) or the payload.
"""
from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass

from app.core.config import get_settings

TTL_SECONDS = 24 * 3600  # the push service keeps an undelivered message this long


@dataclass
class Pushed:
    endpoint: str
    payload: dict


outbox: list[Pushed] = []
gone_endpoints: set[str] = set()  # memory backend: behave like "subscription expired"
failing_endpoints: set[str] = set()  # memory backend: behave like a push service error


class PushGone(Exception):
    """The browser unsubscribed: delete the subscription."""


class PushError(Exception):
    """Temporary failure: retry later."""


def _send(subscription: dict, data: str) -> None:
    import requests
    from pywebpush import WebPushException, webpush

    s = get_settings()
    session = requests.Session()
    session.max_redirects = 0  # the host was checked when the browser subscribed; never follow it elsewhere
    try:
        webpush(
            subscription, data=data, vapid_private_key=s.vapid_private_key, vapid_claims={"sub": s.vapid_subject},
            ttl=TTL_SECONDS, timeout=10, requests_session=session,
        )
    except WebPushException as e:
        status = e.response.status_code if e.response is not None else None
        if status in (404, 410):
            raise PushGone() from None
        raise PushError(f"http={status}") from None
    except (requests.RequestException, ValueError) as e:
        raise PushError(type(e).__name__) from None
    finally:
        session.close()


async def send_push(endpoint: str, p256dh: str, auth: str, payload: dict) -> None:
    backend = get_settings().push_backend
    if backend == "memory":
        if endpoint in gone_endpoints:
            raise PushGone()
        if endpoint in failing_endpoints:
            raise PushError("memory")
        outbox.append(Pushed(endpoint, payload))
        return
    if backend != "webpush":
        raise PushError("push disabled")
    await asyncio.to_thread(_send, {"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}}, json.dumps(payload, ensure_ascii=False))
