import logging

import pytest

from app.core.config import Settings
from app.main import run_startup_checks

# what production_problems() already demands, apart from email (email is optional: decision 3)
PROD_OK = dict(
    secret_key="s" * 48, hmac_key="h" * 48, encryption_key="k", redis_url="redis://r", captcha_backend="turnstile",
    turnstile_secret="t", cookie_secure=True, cors_origins=["https://campushaat.example"], push_backend="disabled",
    payment_mode_bkash="manual", payment_mode_nagad="manual",
    email_backend="auto",  # conftest sets EMAIL_BACKEND=memory for every test; these tests are about the default
)


def test_default_is_totp_only():
    s = Settings(_env_file=None)
    assert s.enabled_methods == ("totp",) and s.email_otp_enabled is False
    assert s.verification_problems() == []


def test_list_parsing():
    s = Settings(_env_file=None, verification_methods=" TOTP, email_otp ,totp")
    assert s.enabled_methods == ("totp", "email_otp")
    assert s.email_otp_enabled is True


def test_unknown_or_empty_method_is_a_problem():
    assert "VERIFICATION_METHODS" in " ".join(Settings(_env_file=None, verification_methods="sms").verification_problems())
    assert Settings(_env_file=None, verification_methods="").verification_problems()
    assert Settings(_env_file=None, verification_methods=" , ").verification_problems()


def test_email_otp_defaults():
    s = Settings(_env_file=None)
    assert (s.email_otp_ttl_seconds, s.email_otp_max_attempts, s.email_otp_resend_cooldown, s.email_otp_sends_per_hour) == (600, 5, 60, 5)
    assert s.smtp_host == ""


@pytest.mark.parametrize(
    "kw,expected",
    [
        ({}, "console"),
        ({"env": "production"}, "disabled"),
        ({"smtp_host": "h"}, "smtp"),
        ({"env": "production", "smtp_host": "h"}, "smtp"),
        ({"email_backend": "console", "env": "production"}, "console"),
        ({"email_backend": "disabled", "smtp_host": "h"}, "disabled"),
        ({"email_backend": "memory"}, "memory"),
    ],
)
def test_resolved_email_backend(kw, expected):
    assert Settings(_env_file=None, **({"email_backend": "auto"} | kw)).resolved_email_backend == expected


def test_email_disabled_needs_no_smtp_even_in_production():  # decision 3
    s = Settings(_env_file=None, env="production", **PROD_OK)
    assert s.resolved_email_backend == "disabled"
    assert not any("SMTP" in p or "EMAIL" in p or "SMS" in p for p in s.production_problems())
    assert s.verification_problems() == []


def test_email_otp_enabled_without_smtp_fails_with_clear_message():
    p = Settings(_env_file=None, env="production", verification_methods="totp,email_otp", **PROD_OK).verification_problems()
    assert any("email_otp needs SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM" in x for x in p)


def test_email_otp_enabled_with_smtp_is_fine():
    s = Settings(
        _env_file=None, env="production", verification_methods="totp,email_otp", smtp_host="h", smtp_user="u", smtp_password="p",
        mail_from="CampusHaat <a@b.c>", **PROD_OK,
    )
    assert s.verification_problems() == []


def test_default_mail_from_does_not_count_as_set():
    s = Settings(_env_file=None, env="production", verification_methods="totp,email_otp", smtp_host="h", smtp_user="u", smtp_password="p", **PROD_OK)
    assert any("email_otp needs MAIL_FROM" in x for x in s.verification_problems())


def test_email_otp_with_console_backend_is_fine_outside_production():  # the e2e stack runs like this
    assert Settings(_env_file=None, verification_methods="totp,email_otp", email_backend="console").verification_problems() == []
    assert Settings(_env_file=None, verification_methods="totp,email_otp", email_backend="memory").verification_problems() == []


def test_email_otp_with_explicit_smtp_needs_credentials_in_any_env():
    p = Settings(_env_file=None, verification_methods="totp,email_otp", email_backend="smtp").verification_problems()
    assert any("email_otp needs" in x for x in p)


SMTP_OK = dict(smtp_host="h", smtp_user="u", smtp_password="p", mail_from="CampusHaat <a@b.c>")


@pytest.mark.parametrize("env", ["production", "development"])
def test_email_otp_with_email_disabled_is_a_problem_even_with_smtp_fields_set(env):
    kw = {**PROD_OK, **SMTP_OK, "email_backend": "disabled"}
    p = Settings(_env_file=None, env=env, verification_methods="totp,email_otp", **kw).verification_problems()
    assert any("EMAIL_BACKEND" in x and "disabled" in x for x in p), p


@pytest.mark.parametrize("backend", ["console", "memory"])
def test_email_otp_in_production_needs_the_smtp_backend(backend):
    kw = {**PROD_OK, **SMTP_OK, "email_backend": backend}
    p = Settings(_env_file=None, env="production", verification_methods="totp,email_otp", **kw).verification_problems()
    assert any("EMAIL_BACKEND=smtp" in x and backend in x for x in p), p


def test_email_otp_in_production_with_auto_and_smtp_host_is_fine():
    kw = {**PROD_OK, **SMTP_OK}  # email_backend stays auto, SMTP_HOST set -> smtp
    assert Settings(_env_file=None, env="production", verification_methods="totp,email_otp", **kw).verification_problems() == []


def test_app_refuses_to_start_when_email_otp_is_on_but_email_is_disabled(settings):
    settings(verification_methods="totp,email_otp", email_backend="disabled", **SMTP_OK)
    with pytest.raises(RuntimeError, match="EMAIL_BACKEND"):
        run_startup_checks()


def test_app_refuses_to_start_when_verification_misconfigured(settings):
    settings(verification_methods="totp,email_otp", email_backend="smtp", smtp_host="")
    with pytest.raises(RuntimeError, match="email_otp needs"):
        run_startup_checks()  # the function main.py's lifespan calls


def test_startup_checks_pass_with_defaults():
    run_startup_checks()


def test_startup_warns_once_when_email_is_disabled(settings, caplog):
    settings(email_backend="disabled")
    with caplog.at_level(logging.WARNING):
        run_startup_checks()
    warnings = [r for r in caplog.records if "email is disabled" in r.getMessage()]
    assert len(warnings) == 1
    assert "security notifications are not emailed (set SMTP_HOST to enable)" in warnings[0].getMessage()


def test_startup_does_not_warn_when_email_is_on(settings, caplog):
    settings(email_backend="memory")
    with caplog.at_level(logging.WARNING):
        run_startup_checks()
    assert not [r for r in caplog.records if "email is disabled" in r.getMessage()]


@pytest.mark.parametrize("backend", ["console", "memory"])
def test_production_refuses_console_or_memory_email_even_with_email_otp_off(backend):  # I3
    p = Settings(_env_file=None, env="production", **{**PROD_OK, "email_backend": backend}).production_problems()
    assert any(x.startswith("EMAIL_BACKEND") for x in p), p


@pytest.mark.parametrize("backend", ["auto", "smtp", "disabled"])
def test_production_accepts_auto_smtp_or_disabled_email(backend):
    p = Settings(_env_file=None, env="production", **{**PROD_OK, "email_backend": backend}).production_problems()
    assert not any(x.startswith("EMAIL_BACKEND") for x in p), p


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "mailpit"])
def test_local_mailpit_trial_needs_no_smtp_login(host):  # M-d
    kw = dict(verification_methods="totp,email_otp", email_backend="smtp", smtp_host=host, smtp_port=1025, mail_from="CampusHaat <a@b.c>")
    assert Settings(_env_file=None, env="development", **kw).verification_problems() == []
    # anywhere else (or in production) the credentials are still demanded
    p = Settings(_env_file=None, env="development", **{**kw, "smtp_port": 587}).verification_problems()
    assert any("SMTP_USER" in x for x in p), p
    p = Settings(_env_file=None, env="production", **{**PROD_OK, **kw}).verification_problems()
    assert any("SMTP_USER" in x for x in p), p
