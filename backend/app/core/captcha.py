"""CAPTCHA hook (Cloudflare Turnstile). The browser sends the widget token in the `X-Captcha-Token` header.

- `CaptchaRequired()` dependency: always on (register, recovery start: each one starts work for an unknown visitor).
- `captcha_after_failures(...)`: login / password reset ask for it only after N failures from that IP **or** for that
  identifier. The identifier counter is keyed on its blind index and counts unknown identifiers too, so whether a
  CAPTCHA is demanded says nothing about whether the account exists.
CAPTCHA_BACKEND=disabled (dev, tests) accepts everything.
"""
from __future__ import annotations

import logging

import httpx
from fastapi import Request

from app.core import kv
from app.core.config import get_settings
from app.core.errors import bad_request
from app.core.net import client_ip, rate_key_ip
from app.core.security import blind_index, normalize_bd_phone, normalize_email

log = logging.getLogger("campushaat")
TURNSTILE_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
_FAIL_TTL = 3600


async def _turnstile_verify(token: str, ip: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            r = await c.post(TURNSTILE_URL, data={"secret": get_settings().turnstile_secret, "response": token, "remoteip": ip})
        return bool(r.json().get("success"))
    except (httpx.HTTPError, ValueError) as e:
        log.error("turnstile verify failed: %s", type(e).__name__)
        return False  # fail closed


async def verify(request: Request) -> None:
    if get_settings().captcha_backend == "disabled":
        return
    token = request.headers.get("x-captcha-token", "")
    if not token:
        raise bad_request("captcha_required")
    if len(token) > 2048 or not await _turnstile_verify(token, client_ip(request)):
        raise bad_request("captcha_failed")


class CaptchaRequired:
    async def __call__(self, request: Request) -> None:
        await verify(request)


def _canonical(identifier: str) -> str:
    """The same account however it is typed (dots, +tags, googlemail, phone formats): otherwise each spelling would
    get its own failure counter."""
    value = identifier.strip()
    if "@" in value:
        return normalize_email(value)
    return normalize_bd_phone(value) or value.lower()


def _fail_keys(scope: str, request: Request, identifier: str) -> tuple[str, str]:
    return f"fail:{scope}:ip:{rate_key_ip(request)}", f"fail:{scope}:id:{blind_index(_canonical(identifier))}"


async def captcha_after_failures(scope: str, request: Request, identifier: str) -> None:
    store, n = kv.get_kv(), get_settings().captcha_after_failures
    a, b = _fail_keys(scope, request, identifier)
    if int(await store.get(a) or 0) >= n or int(await store.get(b) or 0) >= n:
        await verify(request)


async def record_failure(scope: str, request: Request, identifier: str) -> None:
    store = kv.get_kv()
    for key in _fail_keys(scope, request, identifier):
        await store.incr(key, _FAIL_TTL)


async def clear_failures(scope: str, request: Request, identifier: str) -> None:
    await kv.get_kv().delete(_fail_keys(scope, request, identifier)[1])
