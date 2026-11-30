"""The mailer: retries with backoff, a timeout per attempt, never raises, never logs a code or a full address;
the Mailpit STARTTLS rule; the email_otp / email_claim_* templates."""
import asyncio
import logging

import pytest

from app.core import messaging
from app.core.config import Settings
from app.services import templates

TO = "student.name@gmail.com"
CODE = "482915"


@pytest.fixture
def sleeps(monkeypatch):
    """No real sleeping: record the requested backoff instead."""
    calls: list[float] = []

    async def fake(seconds):
        calls.append(seconds)

    monkeypatch.setattr(messaging, "_sleep", fake)
    return calls


def _flaky(monkeypatch, fail_times: int, exc=RuntimeError):
    state = {"calls": 0}
    real = messaging.deliver_email

    async def deliver(to, template, subject, body, meta=None):
        state["calls"] += 1
        if state["calls"] <= fail_times:
            raise exc(f"smtp said no about {to} and {body}")
        await real(to, template, subject, body, meta)

    monkeypatch.setattr(messaging, "deliver_email", deliver)
    return state


async def test_send_retries_then_succeeds(monkeypatch, sleeps):
    state = _flaky(monkeypatch, 2)
    await messaging.send_email(TO, "email_otp", "subj", f"code {CODE}", {"code": CODE})
    assert state["calls"] == 3
    assert sleeps == [1, 4]  # backoff between attempts, none after the last
    assert [m.to for m in messaging.outbox] == [TO]


async def test_send_gives_up_without_raising_and_logs_no_body(monkeypatch, sleeps, caplog):
    state = _flaky(monkeypatch, 99)
    with caplog.at_level(logging.DEBUG, logger="campushaat.messaging"):
        await messaging.send_email(TO, "email_otp", "subj", f"code {CODE}", {"code": CODE})  # must not raise
    assert state["calls"] == 3 and messaging.outbox == []
    assert "failed after 3 attempts" in caplog.text and "RuntimeError" in caplog.text
    assert CODE not in caplog.text and TO not in caplog.text and "student.name" not in caplog.text
    assert "s***@gmail.com" in caplog.text


async def test_timeout_counts_as_a_failure(monkeypatch, sleeps, caplog):
    state = {"calls": 0}

    async def slow(to, template, subject, body, meta=None):
        state["calls"] += 1
        await asyncio.sleep(5)

    monkeypatch.setattr(messaging, "deliver_email", slow)
    await messaging.send_email(TO, "email_otp", "subj", "body", attempts=2, timeout=0.01)
    assert state["calls"] == 2 and sleeps == [1]
    assert "failed after 2 attempts" in caplog.text and "TimeoutError" in caplog.text


async def test_disabled_backend_sends_nothing(monkeypatch, sleeps, caplog):
    monkeypatch.setattr(messaging, "get_settings", lambda: Settings(_env_file=None, email_backend="disabled"))
    with caplog.at_level(logging.DEBUG, logger="campushaat.messaging"):
        await messaging.send_email(TO, "email_otp", "subj", f"code {CODE}")
    assert messaging.outbox == [] and sleeps == []  # nothing failed, so nothing is retried
    assert "failed" not in caplog.text and CODE not in caplog.text and TO not in caplog.text


# ------------------------------------------------------------------ SMTP and Mailpit
class FakeSMTP:
    instances: list["FakeSMTP"] = []

    def __init__(self, host, port, timeout=None):
        self.host, self.port, self.calls = host, port, []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append("login")

    def send_message(self, m):
        self.calls.append("send")


def _smtp(monkeypatch, host, port, user=""):
    FakeSMTP.instances.clear()
    monkeypatch.setattr(messaging.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(messaging, "get_settings", lambda: Settings(_env_file=None, smtp_host=host, smtp_port=port, smtp_user=user, smtp_password="pw" if user else ""))
    messaging._smtp_send(TO, "subj", "body")
    return FakeSMTP.instances[0]


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "mailpit"])
def test_mailpit_on_loopback_skips_starttls(monkeypatch, host):
    assert _smtp(monkeypatch, host, 1025).calls == ["send"]


@pytest.mark.parametrize(
    ("host", "port"),
    [("smtp.gmail.com", 587), ("smtp.gmail.com", 1025), ("relay.example.com", 1025), ("localhost", 587), ("localhost", 25)],
)
def test_everything_else_uses_starttls(monkeypatch, host, port):
    assert _smtp(monkeypatch, host, port).calls == ["starttls", "send"]


def test_starttls_then_login_for_a_real_relay(monkeypatch):
    assert _smtp(monkeypatch, "smtp.gmail.com", 587, user="me@gmail.com").calls == ["starttls", "login", "send"]


# ------------------------------------------------------------------ templates
@pytest.mark.parametrize("lang", ["bn", "en"])
def test_email_otp_template_bn_and_en_contain_code_and_minutes(lang):
    subject, body = templates.email("email_otp", lang, code=CODE, minutes=10, purpose_label="sign-up")
    assert CODE in body and "10" in body and "sign-up" in body
    assert subject and "{" not in subject and "{" not in body


def test_email_otp_says_campushaat_never_asks_for_the_code_by_phone():
    _, en = templates.email("email_otp", "en", code=CODE, minutes=10, purpose_label="sign-up")
    _, bn = templates.email("email_otp", "bn", code=CODE, minutes=10, purpose_label="নিবন্ধন")
    assert "never asks" in en and "phone" in en
    assert "ফোনে" in bn and "কখনো" in bn


@pytest.mark.parametrize("name", ["email_claim_approved", "email_claim_rejected"])
@pytest.mark.parametrize("lang", ["bn", "en"])
def test_email_claim_result_templates(name, lang):
    subject, body = templates.email(name, lang, login="https://campushaat.example/login")
    assert subject and body and "{" not in subject + body


def test_email_claim_approved_links_to_login():
    _, body = templates.email("email_claim_approved", "en", login="https://campushaat.example/login")
    assert "https://campushaat.example/login" in body


def test_unknown_language_falls_back_to_bangla():
    assert templates.email("email_otp", "fr", code=CODE, minutes=10, purpose_label="x") == templates.email("email_otp", "bn", code=CODE, minutes=10, purpose_label="x")


def test_no_sms_left():
    """SMS is gone everywhere: no sender, no gateway, no setting, in any file under backend/app."""
    import re
    from pathlib import Path

    app_dir = Path(__file__).resolve().parents[1] / "app"
    repo = app_dir.parents[1]
    # code: senders, gateways and any sms_* setting / SMS_* variable; config files: any SMS_* variable or sms_* name
    pattern = re.compile(r"bulksms|send_sms|sms_\w+|SMS_\w+", re.IGNORECASE)
    files = [*app_dir.rglob("*.py"), repo / ".env.example", *repo.glob("docker-compose*.yml")]
    hits = [f"{p.name}:{n}" for p in files if p.exists() for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1) if pattern.search(line)]
    assert hits == []
    assert (repo / ".env.example").exists()
    assert not hasattr(messaging, "send_sms")
    assert not hasattr(templates, "sms") and not hasattr(templates, "SMS")
    assert not (app_dir / "services" / "otp.py").exists()


@pytest.mark.parametrize("name", ["recovery_submitted_notice", "recovery_approved_notice"])
@pytest.mark.parametrize("lang", ["en", "bn"])
def test_recovery_notice_mails_carry_only_the_sign_in_link(name, lang):
    subject, body = templates.email(name, lang, login="https://campushaat.example/login", usable_after="2026-12-01 10:00")
    assert "https://campushaat.example/login" in body and "/recover/" not in body and "{" not in subject + body


@pytest.mark.parametrize("lang", ["en", "bn"])
def test_recovery_cancelled_mail_is_true_for_both_cancel_paths(lang):
    """The in-app cancel keeps the canceller's own session, so the mail must not claim every device was logged out."""
    _, body = templates.email("recovery_cancelled", lang)
    assert "every device" not in body and "সব ডিভাইস থেকে" not in body
    assert ("except" in body) if lang == "en" else ("ছাড়া" in body)
