"""Report to admin (the footer button). A report is two things: an encrypted message in the account's one `support`
chat (written through services/chat.py, so it is sealed like every message) and a queue row (`SupportReport`) with the
category, status and assignee. The row never holds text, so the admin inbox lists reports without decrypting anything."""
from __future__ import annotations

import hashlib
import hmac
import re
import uuid
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, conflict
from app.core.kv import get_kv
from app.core.ratelimit import check_limit
from app.models import Message, SupportReport, User
from app.models.enums import SupportReportCategory
from app.services import chat

MIN_LENGTH = 10
LINK_MAX = 300
DUP_WINDOW_SECONDS = 24 * 3600  # the same report is not sent twice in a day
LABEL = {  # what the admin reads on top of the message (the UI shows the category from the row, in the viewer's language)
    SupportReportCategory.BUG: "Bug", SupportReportCategory.PAYMENT: "Payment", SupportReportCategory.DELIVERY: "Delivery",
    SupportReportCategory.ACCOUNT: "Account", SupportReportCategory.ABUSE: "Abuse", SupportReportCategory.OTHER: "Other",
}
# C0/C1 controls except tab and newline, and the bidi overrides that make text read differently from how it is stored.
# Zero-width joiners stay: Bangla needs them.
_STRIP = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]")
# whitespace, controls, quotes, angle brackets and backslashes never belong in a link we show an admin
_BAD_LINK_CHAR = re.compile(r"[\s\x00-\x1f\x7f<>\"'`\\]")


def clean_text(text: str) -> str:
    return _STRIP.sub("", text.replace("\r\n", "\n").replace("\r", "\n")).strip()


def clean_link(link: str | None) -> str | None:
    """None for no link; the link itself if it is a plain https address; otherwise `report_link_invalid`."""
    link = (link or "").strip()
    if not link:
        return None
    try:
        parts = urlsplit(link)
        host, _ = parts.hostname, parts.port  # .port raises on a bad port
    except ValueError:
        raise bad_request("report_link_invalid") from None
    ok = (
        len(link) <= LINK_MAX and parts.scheme == "https" and host and "." in host
        and not parts.username and not parts.password and not _BAD_LINK_CHAR.search(link)
    )
    if not ok:
        raise bad_request("report_link_invalid")
    return link


def _dup_key(user_id: uuid.UUID, text: str) -> str:
    norm = " ".join(text.lower().split())
    return "reportdup:" + hmac.new(get_settings().hmac_key.encode(), f"{user_id.hex}:{norm}".encode(), hashlib.sha256).hexdigest()


async def _by_client_id(db: AsyncSession, user: User, client_msg_id: str | None) -> SupportReport | None:
    if not client_msg_id:
        return None
    return (await db.execute(
        select(SupportReport).join(Message, Message.id == SupportReport.message_id)
        .where(Message.sender_id == user.id, Message.client_msg_id == client_msg_id)
    )).scalar_one_or_none()


async def create(db: AsyncSession, user: User, category: SupportReportCategory, text: str, screenshot_url: str | None, client_msg_id: str | None) -> SupportReport:
    """Write the report into the account's support chat and queue it. Raises `report_too_short`, `report_link_invalid`,
    `rate_limited` (per account and hour), `report_duplicate`, and what the chat raises for its own limits."""
    text, link = clean_text(text), clean_link(screenshot_url)
    if len(text) < MIN_LENGTH:
        raise bad_request("report_too_short")
    if (again := await _by_client_id(db, user, client_msg_id)) is not None:  # a retry of a send that did arrive
        return again
    conv = await chat.support_conversation(db, user)  # also refuses admins
    await check_limit("support_report", user.id.hex, get_settings().support_reports_per_hour, 3600)
    if await get_kv().incr(_dup_key(user.id, text), DUP_WINDOW_SECONDS) > 1:
        raise conflict("report_duplicate", "This report was already sent.")
    body = f"Report · {LABEL[category]}\n{text}" + (f"\n\nScreenshot: {link}" if link else "")
    msg = await chat.post_as_member(db, conv, user, body, client_msg_id)
    report = SupportReport(account_id=user.id, conversation_id=conv.id, message_id=msg.id, category=category)
    db.add(report)
    await db.flush()
    return report
