"""SMS one-time code abuse: brute force, parallel guessing, replay, expiry, resend flooding, SMS pumping."""
import asyncio
import logging

import httpx
import pytest
from fastapi import BackgroundTasks

from app.core import messaging
from app.core.errors import AppError
from app.services import otp
from tests import helpers as h


def _code(r) -> str:
    return r.json()["detail"]["code"]


async def test_brute_force_stops_after_five_attempts_even_with_the_right_code(client):
    tok = await h.start_registration(client, "bf@example.com", "01711111111")
    right = h.sms_code("01711111111")
    wrong = "000000" if right != "000000" else "111111"
    for _ in range(5):
        r = await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": wrong})
        assert _code(r) == "invalid_code"
    r = await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": right})
    assert r.status_code == 400 and _code(r) == "otp_attempts_exceeded"
    # the code is destroyed, not just paused
    r = await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": right})
    assert _code(r) == "otp_expired"


async def test_parallel_guesses_cannot_get_more_than_five_tries():
    bg = BackgroundTasks()
    await otp.issue("reg", "race", "+8801711111111", "idx-race", "1.2.3.4", bg, "reg_otp")
    code = bg.tasks[0].args[3]["code"]
    wrong = "000000" if code != "000000" else "111111"

    async def guess(c):
        try:
            await otp.check("reg", "race", c)
            return "ok"
        except AppError as e:
            return e.detail["code"]

    results = await asyncio.gather(*[guess(wrong) for _ in range(20)], guess(code))
    assert results.count("invalid_code") == 5
    assert "ok" not in results  # the right code arrived after the budget was spent


async def test_code_is_single_use_and_bound_to_its_challenge():
    bg = BackgroundTasks()
    await otp.issue("reg", "one", "+8801711111111", "idx-1", "1.2.3.4", bg, "reg_otp")
    code = bg.tasks[0].args[3]["code"]
    with pytest.raises(AppError) as e:
        await otp.check("rec", "one", code)  # other purpose
    assert e.value.detail["code"] == "otp_expired"
    await otp.check("reg", "one", code)
    with pytest.raises(AppError) as e:  # replay
        await otp.check("reg", "one", code)
    assert e.value.detail["code"] == "otp_expired"


async def test_code_expires_after_five_minutes(client, kv_clock):
    tok = await h.start_registration(client, "exp@example.com", "01711111111")
    kv_clock["t"] += 5 * 60 + 1
    r = await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": h.sms_code("01711111111")})
    assert _code(r) == "otp_expired"


async def test_resend_cooldown_send_limit_and_old_code_invalidated(client, kv_clock):
    tok = await h.start_registration(client, "rs@example.com", "01711111111")
    first = h.sms_code("01711111111")
    r = await client.post("/auth/register/phone/resend", json={"registration_token": tok})
    assert r.status_code == 429 and _code(r) == "otp_cooldown" and int(r.headers["retry-after"]) > 0
    kv_clock["t"] += 61
    assert (await client.post("/auth/register/phone/resend", json={"registration_token": tok})).status_code == 200
    second = h.sms_code("01711111111")
    kv_clock["t"] += 61
    assert (await client.post("/auth/register/phone/resend", json={"registration_token": tok})).status_code == 200
    third = h.sms_code("01711111111")
    kv_clock["t"] += 61
    r = await client.post("/auth/register/phone/resend", json={"registration_token": tok})
    assert r.status_code == 429 and _code(r) == "otp_send_limit"  # 3 SMS per registration, no more
    sms = [m for m in messaging.outbox if m.kind == "sms"]
    assert len(sms) == 3
    if first != third:
        r = await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": first})
        assert _code(r) == "invalid_code"
    if second != third:
        r = await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": second})
        assert _code(r) == "invalid_code"
    assert (await client.post("/auth/register/phone/verify", json={"registration_token": tok, "code": third})).status_code == 200


async def test_one_phone_gets_at_most_five_sms_a_day_across_registrations(client):
    inst = await h.first_institution_id()
    for i in range(5):
        assert (await client.post("/auth/register", json=h.reg_body(f"pump{i}@example.com", "01711111111", inst))).status_code == 202
    r = await client.post("/auth/register", json=h.reg_body("pump9@example.com", "01711111111", inst))
    assert r.status_code == 429 and _code(r) == "sms_limit"
    assert len([m for m in messaging.outbox if m.kind == "sms"]) == 5


async def test_per_ip_sms_limit(client, settings):
    settings(rate_limit_enabled=True, sms_per_ip_per_hour=2)
    inst = await h.first_institution_id()
    for i in range(2):
        assert (await client.post("/auth/register", json=h.reg_body(f"ip{i}@example.com", f"017100000{i:02d}", inst))).status_code == 202
    r = await client.post("/auth/register", json=h.reg_body("ip9@example.com", "01710000099", inst))
    assert r.status_code == 429 and _code(r) == "rate_limited"


async def test_global_daily_sms_cap_stops_sending(client, settings):
    settings(sms_daily_cap=1)
    inst = await h.first_institution_id()
    assert (await client.post("/auth/register", json=h.reg_body("cap1@example.com", "01710000001", inst))).status_code == 202
    r = await client.post("/auth/register", json=h.reg_body("cap2@example.com", "01710000002", inst))
    assert r.status_code == 503 and _code(r) == "sms_unavailable"
    assert len([m for m in messaging.outbox if m.kind == "sms"]) == 1


async def test_only_bangladeshi_mobile_numbers_get_an_sms(client):
    inst = await h.first_institution_id()
    for bad in ("+447911123456", "01212345678", "+12025550123"):
        r = await client.post("/auth/register", json=h.reg_body("intl@example.com", bad, inst))
        assert r.status_code == 400 and _code(r) == "invalid_phone"
    assert messaging.outbox == []


async def test_gateway_failure_is_reported_and_the_code_never_logged(client, settings, monkeypatch, caplog):
    settings(sms_backend="bulksmsbd", bulksmsbd_api_key="k", bulksmsbd_sender_id="8809617000000")
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["body"] = request.content.decode()
        return httpx.Response(200, json={"response_code": 1007, "error_message": "Balance Insufficient"})

    real = httpx.AsyncClient
    monkeypatch.setattr(messaging.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(otp, "new_otp", lambda: "424242")
    caplog.set_level(logging.INFO)
    tok = await h.start_registration(client, "gw@example.com", "01711111111")
    st = (await client.post("/auth/register/status", json={"registration_token": tok})).json()
    assert st["sms_failed"] is True
    assert "number=8801711111111" in seen["body"] and "api_key=k" in seen["body"] and "424242" in seen["body"]
    assert "424242" not in caplog.text
    assert "1711111111" not in caplog.text  # the number is masked in logs
    assert "sms reg_otp" in caplog.text  # ...but the failure itself is logged


async def test_bulksmsbd_success_response_is_accepted(settings, monkeypatch):
    settings(sms_backend="bulksmsbd", bulksmsbd_api_key="k", bulksmsbd_sender_id="s")
    real = httpx.AsyncClient
    monkeypatch.setattr(messaging.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"response_code": 202, "success_message": "SMS Submitted Successfully"})), **kw))
    await messaging._bulksmsbd_send("+8801711111111", "hello")  # no exception
