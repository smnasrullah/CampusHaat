"""Outgoing email and SMS.

Backends (settings EMAIL_BACKEND / SMS_BACKEND):
- console : development. The log says only that a message was sent (masked address); the full text is written to
            storage/dev-outbox/ so you can click the link or read the code without a real gateway.
- memory  : tests. Messages are appended to `outbox`.
- smtp    : any SMTP relay with STARTTLS (Brevo: smtp-relay.brevo.com:587, login = SMTP login, password = SMTP key).
- bulksmsbd: BulkSMSBD HTTP API. NOTE: their docs are behind a login; the request format below
            (api_key, type, number, senderid, message -> JSON response_code 202) must be confirmed with a real key.

Sending happens in a background task after the HTTP response, so a known and an unknown account take the same time.
Never log message bodies: they contain codes and links.
"""
from __future__ import annotations

import asyncio
import json
import logging
import smtplib
import ssl
import uuid
from dataclasses import dataclass, field
from email.message import EmailMessage
from pathlib import Path

import httpx

from app.core import kv
from app.core.config import get_settings
from app.core.security import mask_email, mask_phone

log = logging.getLogger("campushaat.messaging")


@dataclass
class Sent:
    kind: str  # "email" | "sms"
    to: str
    template: str
    subject: str
    body: str
    meta: dict = field(default_factory=dict)  # tokens/codes, memory backend only (tests read them)


outbox: list[Sent] = []


class DeliveryError(Exception):
    pass


def _dev_outbox(msg: Sent) -> None:
    folder = Path(get_settings().storage_dir) / "dev-outbox"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{msg.kind}-{uuid.uuid4().hex[:8]}.txt"
    path.write_text(f"To: {msg.to}\nTemplate: {msg.template}\nSubject: {msg.subject}\n\n{msg.body}\n", encoding="utf-8")
    log.info("dev %s %s -> %s (full text in %s)", msg.kind, msg.template, mask_email(msg.to) if msg.kind == "email" else mask_phone(msg.to), path.name)


def _smtp_send(to: str, subject: str, body: str) -> None:
    s = get_settings()
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = s.mail_from, to, subject
    m.set_content(body)
    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password)
        smtp.send_message(m)


async def _bulksmsbd_send(phone: str, text: str) -> None:
    s = get_settings()
    params = {"api_key": s.bulksmsbd_api_key, "type": "text", "number": phone.lstrip("+"), "senderid": s.bulksmsbd_sender_id, "message": text}
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.post(s.bulksmsbd_url, data=params)
    try:
        data = r.json()
    except json.JSONDecodeError:
        data = {}
    code = data.get("response_code") if isinstance(data, dict) else None
    if r.status_code != 200 or str(code) != "202":
        # the gateway's error text never contains the code we sent, but keep logs minimal anyway
        raise DeliveryError(f"bulksmsbd http={r.status_code} response_code={code}")


async def deliver_email(to: str, template: str, subject: str, body: str, meta: dict | None = None) -> None:
    """Send now; raises on failure (for callers that retry)."""
    backend = get_settings().resolved_email_backend
    msg = Sent("email", to, template, subject, body, meta or {})
    if backend == "memory":
        outbox.append(msg)
    elif backend == "console":
        _dev_outbox(msg)
    elif backend == "smtp":
        await asyncio.to_thread(_smtp_send, to, subject, body)
    # "disabled": nothing is sent (startup logs a warning)


async def send_email(to: str, template: str, subject: str, body: str, meta: dict | None = None) -> None:
    try:
        await deliver_email(to, template, subject, body, meta)
    except Exception as e:  # noqa: BLE001 - a mail failure must never surface as a 500 after the response
        log.error("email %s to %s failed: %s", template, mask_email(to), type(e).__name__)


async def send_sms(to: str, template: str, body: str, meta: dict | None = None, fail_flag: str | None = None) -> None:
    """`fail_flag`: KV key set when delivery fails, so the UI can say "SMS failed, resend"."""
    backend = get_settings().sms_backend
    msg = Sent("sms", to, template, "", body, meta or {})
    try:
        if backend == "memory":
            outbox.append(msg)
        elif backend == "console":
            _dev_outbox(msg)
        else:
            await _bulksmsbd_send(to, body)
    except Exception as e:  # noqa: BLE001
        log.error("sms %s to %s failed: %s", template, mask_phone(to), e if isinstance(e, DeliveryError) else type(e).__name__)
        if fail_flag:
            try:
                await kv.get_kv().set(fail_flag, "1", 3600)
            except Exception:  # noqa: BLE001, S110 - best effort only
                pass
