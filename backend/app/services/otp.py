"""SMS one-time codes (registration and recovery). All state lives in the KV store (Redis in production).

Abuse limits here are ALWAYS on (they do not follow RATE_LIMIT_ENABLED), except the per-IP SMS limit:
- 6-digit code from the CSPRNG, stored only as an HMAC bound to purpose + challenge id, valid OTP_MINUTES.
- OTP_MAX_ATTEMPTS per code. The counter is incremented BEFORE comparing, atomically, so parallel guesses cannot
  get extra tries. The code is destroyed after a success or when the attempts run out.
- resend cooldown, OTP_MAX_SENDS per challenge, SMS_PER_PHONE_PER_DAY across all challenges, SMS_DAILY_CAP overall.
"""
from __future__ import annotations

import logging

from fastapi import BackgroundTasks

from app.core import kv
from app.core.config import get_settings
from app.core.errors import bad_request, too_many, unavailable
from app.core.messaging import send_sms
from app.core.ratelimit import check_limit
from app.core.security import new_otp, otp_hash, same
from app.models.base import utcnow
from app.services import templates

log = logging.getLogger("campushaat")


def _keys(purpose: str, cid: str) -> dict[str, str]:
    base = f"{purpose}:{cid}"
    return {"code": f"otp:{base}", "att": f"otp-att:{base}", "sends": f"otp-sends:{base}", "cd": f"otp-cd:{base}", "failed": f"sms-failed:{base}"}


async def issue(purpose: str, cid: str, phone: str, phone_idx: str, ip_key: str, bg: BackgroundTasks, template: str) -> int:
    """Create a fresh code and queue the SMS. Returns seconds until a resend is allowed."""
    s, store, k = get_settings(), kv.get_kv(), _keys(purpose, cid)
    if not await store.set_nx(k["cd"], "1", s.otp_resend_seconds):
        raise too_many("otp_cooldown", "Wait before asking for another code.", retry_after=await store.ttl(k["cd"]))
    if await store.incr(k["sends"], s.registration_hours * 3600) > s.otp_max_sends:
        raise too_many("otp_send_limit", "No more codes for this request. Start again later.")
    allowed, retry = await store.hit(f"sms-phone:{phone_idx}", s.sms_per_phone_per_day, 86400)
    if not allowed:
        raise too_many("sms_limit", "Too many codes sent to this number today.", retry_after=retry)
    await check_limit("sms-ip", ip_key, s.sms_per_ip_per_hour, 3600)
    day = utcnow().strftime("%Y%m%d")
    if await store.incr(f"sms-day:{day}", 2 * 86400) > s.sms_daily_cap:
        log.error("SMS daily cap (%s) reached: sending stopped until tomorrow (UTC)", s.sms_daily_cap)
        raise unavailable("sms_unavailable", "SMS is temporarily unavailable. Try again later.")

    code = new_otp()
    ttl = s.otp_minutes * 60
    await store.set(k["code"], otp_hash(purpose, cid, code), ttl)
    await store.delete(k["att"], k["failed"])  # a new code gets fresh attempts; the old code is overwritten
    bg.add_task(send_sms, phone, template, templates.sms(template, code=code, minutes=s.otp_minutes), {"code": code}, k["failed"])
    return s.otp_resend_seconds


async def check(purpose: str, cid: str, code: str) -> None:
    """Raise unless `code` is the live code for this challenge. Consumes the code on success."""
    s, store, k = get_settings(), kv.get_kv(), _keys(purpose, cid)
    stored = await store.get(k["code"])
    if stored is None:
        raise bad_request("otp_expired", "The code expired. Ask for a new one.")
    attempts = await store.incr(k["att"], s.otp_minutes * 60)
    if attempts > s.otp_max_attempts:
        await store.delete(k["code"])
        raise bad_request("otp_attempts_exceeded", "Too many wrong codes. Ask for a new one.")
    code = (code or "").strip().replace(" ", "")
    if not (len(code) == 6 and code.isdigit() and same(otp_hash(purpose, cid, code), stored)):
        raise bad_request("invalid_code")
    await store.delete(k["code"], k["att"])  # single use


async def sms_failed(purpose: str, cid: str) -> bool:
    return await kv.get_kv().get(_keys(purpose, cid)["failed"]) is not None


async def resend_after(purpose: str, cid: str) -> int:
    return await kv.get_kv().ttl(_keys(purpose, cid)["cd"])
