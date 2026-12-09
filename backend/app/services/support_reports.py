"""Report to admin (the footer button). A report is two things: an encrypted message in the account's one `support`
chat (written through services/chat.py, so it is sealed like every message) and a queue row (`SupportReport`) with the
category, status and assignee. The row never holds text, so the admin inbox lists reports without decrypting anything."""
from __future__ import annotations

import hashlib
import hmac
import re
import uuid
from urllib.parse import urlsplit

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, conflict, not_found
from app.core.kv import get_kv
from app.core.ratelimit import check_limit
from app.models import Message, SupportReport, User
from app.models.base import utcnow
from app.models.enums import AccountType, SupportReportCategory, SupportReportStatus
from app.schemas.api import SupportBulkResolveOut, SupportReportCounts, SupportReportRow
from app.services.common import notify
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


# --------------------------------------------------------------- admin queue
async def _rows(db: AsyncSession, admin: User, reports: list[SupportReport]) -> list[SupportReportRow]:
    ids = {r.account_id for r in reports} | {r.assignee_id for r in reports if r.assignee_id}
    names = await chat.display_names(db, ids, viewer=admin)  # one query for everybody
    return [
        SupportReportRow(
            id=r.id, conversation_id=r.conversation_id, account_id=r.account_id, account_name=names.get(r.account_id, ("-", AccountType.USER))[0],
            account_type=names.get(r.account_id, ("-", AccountType.USER))[1], category=r.category, status=r.status, assignee_id=r.assignee_id,
            assignee_name=names[r.assignee_id][0] if r.assignee_id in names else None, created_at=r.created_at, updated_at=r.updated_at, resolved_at=r.resolved_at,
        )
        for r in reports
    ]


def like_pattern(q: str) -> str:
    r"""`q` as a LIKE pattern matching it anywhere, its own % _ and \ taken literally (escape character: backslash)."""
    return "%" + q.replace("\\", r"\\").replace("%", r"\%").replace("_", r"\_") + "%"


async def queue(
    db: AsyncSession, admin: User, status: SupportReportStatus | None, assignee: str | None, limit: int, offset: int,
    category: SupportReportCategory | None = None, q: str | None = None,
) -> list[SupportReportRow]:
    """`assignee`: "me", "none", or an admin's id. `q` looks in the reporting account's name, never in message text."""
    stmt = select(SupportReport)
    if category is not None:
        stmt = stmt.where(SupportReport.category == category)
    if q and q.strip():
        stmt = stmt.join(User, User.id == SupportReport.account_id).where(User.full_name.ilike(like_pattern(q.strip()), escape="\\"))
    if status is not None:
        stmt = stmt.where(SupportReport.status == status)
    if assignee == "me":
        stmt = stmt.where(SupportReport.assignee_id == admin.id)
    elif assignee == "none":
        stmt = stmt.where(SupportReport.assignee_id.is_(None))
    elif assignee:
        stmt = stmt.where(SupportReport.assignee_id == uuid.UUID(assignee))
    found = (await db.execute(stmt.order_by(SupportReport.created_at.desc(), SupportReport.id.desc()).limit(limit).offset(offset))).scalars().all()
    return await _rows(db, admin, list(found))


async def counts(db: AsyncSession) -> SupportReportCounts:
    got = dict((await db.execute(select(SupportReport.status, func.count(SupportReport.id)).group_by(SupportReport.status))).all())
    return SupportReportCounts(**{s.value: got.get(s, 0) for s in SupportReportStatus})


async def update(db: AsyncSession, admin: User, report_id: uuid.UUID, fields: set[str], status: SupportReportStatus | None, assignee_id: uuid.UUID | None) -> SupportReportRow:
    """Assigning an open report starts the work; resolving stamps who and when; reopening clears that."""
    report = (await db.execute(select(SupportReport).where(SupportReport.id == report_id))).scalar_one_or_none()
    if report is None:
        raise not_found("report_not_found")
    if "assignee_id" in fields:
        if assignee_id is not None:
            ok = (await db.execute(select(User.id).where(User.id == assignee_id, User.account_type == AccountType.ADMIN))).first()
            if ok is None:
                raise bad_request("assignee_not_admin")
            if report.status == SupportReportStatus.OPEN and "status" not in fields:
                report.status = SupportReportStatus.IN_PROGRESS
        report.assignee_id = assignee_id
    if "status" in fields and status is not None:
        if status == SupportReportStatus.RESOLVED and report.status != status:
            await notify(db, report.account_id, "support_resolved", target=("conversation", report.conversation_id))
        report.status = status
        report.resolved_at, report.resolved_by = (utcnow(), admin.id) if status == SupportReportStatus.RESOLVED else (None, None)
    await db.flush()
    await db.refresh(report)
    return (await _rows(db, admin, [report]))[0]


async def resolve_many(db: AsyncSession, admin: User, ids: list[uuid.UUID]) -> SupportBulkResolveOut:
    """Resolve each open / in-progress report (one notice to its sender each); resolved ones are left as they are."""
    found = {r.id: r for r in (await db.execute(select(SupportReport).where(SupportReport.id.in_(ids)).with_for_update())).scalars().all()}
    resolved, already = [], []
    now = utcnow()
    for rid in ids:
        report = found.get(rid)
        if report is None:
            continue
        if report.status == SupportReportStatus.RESOLVED:
            already.append(rid)
            continue
        report.status, report.resolved_at, report.resolved_by = SupportReportStatus.RESOLVED, now, admin.id
        await notify(db, report.account_id, "support_resolved", target=("conversation", report.conversation_id))
        resolved.append(rid)
    await db.flush()
    return SupportBulkResolveOut(resolved=resolved, already=already, missing=[i for i in ids if i not in found])


async def on_admin_reply(db: AsyncSession, conv_id: uuid.UUID, admin: User) -> None:
    """An admin answered in a support chat: its open reports are now being worked on, by the first one who answered.
    Resolved reports stay resolved (a reply does not reopen them)."""
    for r in (await db.execute(select(SupportReport).where(SupportReport.conversation_id == conv_id, SupportReport.status == SupportReportStatus.OPEN))).scalars():
        r.status = SupportReportStatus.IN_PROGRESS
        r.assignee_id = r.assignee_id or admin.id
