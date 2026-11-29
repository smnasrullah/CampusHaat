"""SMS one-time code service (still used by account recovery until it moves off SMS): parallel guessing, replay,
challenge binding. The sign-up equivalents (brute force, expiry, resend limits) live in test_email_otp.py and
test_registration.py."""
import asyncio

import httpx
import pytest
from fastapi import BackgroundTasks

from app.core import messaging
from app.core.errors import AppError
from app.services import otp
from tests import helpers as h


def _code(r) -> str:
    return r.json()["detail"]["code"]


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


async def test_only_bangladeshi_mobile_numbers_get_an_sms(client):
    inst = await h.first_institution_id()
    for bad in ("+447911123456", "01212345678", "+12025550123"):
        r = await client.post("/auth/register", json=h.reg_body("intl@example.com", bad, inst))
        assert r.status_code == 400 and _code(r) == "invalid_phone"
    assert messaging.outbox == []


async def test_bulksmsbd_success_response_is_accepted(settings, monkeypatch):
    settings(sms_backend="bulksmsbd", bulksmsbd_api_key="k", bulksmsbd_sender_id="s")
    real = httpx.AsyncClient
    monkeypatch.setattr(messaging.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"response_code": 202, "success_message": "SMS Submitted Successfully"})), **kw))
    await messaging._bulksmsbd_send("+8801711111111", "hello")  # no exception
