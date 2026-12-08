"""What leaves the server for someone without an account: the rules, and the builders of the *PublicOut answers.

Every field a guest receives is named here or in schemas/public.py. Nothing is copied from a full model by default.
"""
import re
import uuid
from collections.abc import Iterable
from xml.sax.saxutils import escape

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, not_found
from app.models import Listing, Posting, Proposal, Shop, User
from app.models.enums import ListingStatus, PostStatus, ProposalStatus, Visibility
from app.schemas.api import ListingImageOut, NameOut
from app.schemas.public import ListingPublicDetailOut, ListingPublicOut, PostingPublicDetailOut, PostingPublicOut, SellerPublicOut
from app.services import places
from app.services.visibility import SELLER_MAY_SELL

# against copying the whole catalogue: small pages, and only so far down
PAGE_SIZE = 24
MAX_RESULTS = 480
EXCERPT = 140
MAX_SKILLS = 6
SITEMAP_LIMIT = 45_000  # a sitemap file may hold 50 000 addresses
ON_SHOW = (ListingStatus.ACTIVE, ListingStatus.SOLD)

HIDDEN = "[…]"
# Anyone can write long text, and guest pages mask all of it: no pattern may start over inside a run it has already read
# (that is quadratic). Hence the look-behind on addresses and the fixed first character of the country code.
_EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_SEP = r"[\s\-.()]*"
# a Bangladeshi mobile number however it is typed, in Latin or Bangla digits (\d matches both)
_PHONE = re.compile(rf"(?<!\d)(?:(?:\+{_SEP})?[8৮]{{2}}{_SEP})?[0০]{_SEP}[1১]{_SEP}[3-9৩-৯](?:{_SEP}\d){{8}}(?!\d)")
_HONORIFICS = {"md", "mohd", "mst", "most", "mr", "mrs", "ms", "dr", "prof", "engr", "মোঃ", "মো", "মোছাঃ", "ডাঃ", "ড"}


def scrub(text: str | None) -> str | None:
    """Contact details people type into free text are for members only."""
    return None if text is None else _PHONE.sub(HIDDEN, _EMAIL.sub(HIDDEN, text))


def excerpt(text: str, length: int = EXCERPT) -> str:
    """The first words, as one line of plain text. Contact details are removed BEFORE cutting: half a number is
    still most of a number."""
    flat = " ".join((scrub(text) or "").split())
    if len(flat) <= length:
        return flat
    cut = flat[:length]
    return (cut.rsplit(" ", 1)[0] if " " in cut[length // 2 :] else cut).rstrip() + "…"


def first_name(full_name: str) -> str:
    words = (scrub(full_name) or "").split()
    for word in words:
        if word.rstrip(".:ঃ").lower() not in _HONORIFICS and word.rstrip(".").lower() not in _HONORIFICS:
            return word
    return words[0] if words else ""


def proposal_bucket(count: int) -> str:
    if count == 0:
        return "0"
    return "1–5" if count <= 5 else "5+"


def check_depth(page: int, page_size: int) -> None:
    if page * page_size > MAX_RESULTS:
        raise bad_request("guest_page_limit", "Log in to see more results.")


# ------------------------------------------------------------------ postings
def _guest_may_see():
    return (Posting.visibility == Visibility.PUBLIC, Posting.status == PostStatus.OPEN)


async def posting(db: AsyncSession, posting_id: uuid.UUID) -> PostingPublicDetailOut:
    row = (await db.execute(select(Posting).where(Posting.id == posting_id, *_guest_may_see()))).scalar_one_or_none()
    if row is None:  # the same answer for private, university, finished and never-existed
        raise not_found("posting_not_found")
    card = (await posting_cards(db, [row]))[0]
    return PostingPublicDetailOut(**card.model_dump(), requires_login=True)


async def posting_cards(db: AsyncSession, rows: list[Posting]) -> list[PostingPublicOut]:
    names = await places.institution_names(db, (r.institution_id for r in rows))
    counts: dict[uuid.UUID, int] = {}
    if rows:
        stmt = (
            select(Proposal.posting_id, func.count())
            .where(Proposal.posting_id.in_([r.id for r in rows]), Proposal.status != ProposalStatus.WITHDRAWN)
            .group_by(Proposal.posting_id)
        )
        counts = dict((await db.execute(stmt)).all())
    return [
        PostingPublicOut(
            id=r.id,
            post_type=r.post_type,
            title=scrub(r.title),
            description_excerpt=excerpt(r.description),
            skills=[scrub(s) for s in (r.skills or [])[:MAX_SKILLS]],
            budget_min=r.budget_min,
            budget_max=r.budget_max,
            institution_name=NameOut(**names[r.institution_id]) if r.institution_id in names else None,
            created_at=r.created_at,
            proposal_count=proposal_bucket(counts.get(r.id, 0)),
        )
        for r in rows
    ]


# ------------------------------------------------------------------ listings
_SCRUBBED = ("title", "description", "department", "course_code", "author", "isbn", "edition", "publisher", "brand")
_AS_IS = ("id", "kind", "category_id", "condition", "price", "quantity", "status", "institution_id", "rating", "rating_count", "created_at")


async def listing_cards(db: AsyncSession, rows: Iterable[Listing]) -> list[ListingPublicOut]:
    rows = list(rows)
    universities = await places.institution_names(db, (r.institution_id for r in rows))
    districts = await places.district_names(db, (r.area_id for r in rows))
    return [
        ListingPublicOut(
            **{k: getattr(r, k) for k in _AS_IS},
            **{k: scrub(getattr(r, k)) for k in _SCRUBBED},
            images=[ListingImageOut.model_validate(i) for i in r.images],
            institution=NameOut(**universities[r.institution_id]) if r.institution_id in universities else None,
            district=NameOut(**districts[r.area_id]) if r.area_id in districts else None,
        )
        for r in rows
    ]


async def listing_detail(db: AsyncSession, listing_id: uuid.UUID) -> ListingPublicDetailOut:
    row = (await db.execute(select(Listing).where(Listing.id == listing_id, Listing.status.in_(ON_SHOW), SELLER_MAY_SELL))).scalar_one_or_none()
    if row is None:
        raise not_found("listing_not_found")
    card = (await listing_cards(db, [row]))[0]
    seller = (await db.execute(select(User).where(User.id == row.seller_id))).scalar_one()
    return ListingPublicDetailOut(
        **dict(card),
        seller=SellerPublicOut(first_name=first_name(seller.full_name), rating=seller.rating_as_seller, rating_count=seller.rating_count),
        shop_slug=(await db.execute(select(Shop.slug).where(Shop.id == row.shop_id))).scalar_one_or_none() if row.shop_id else None,
    )


# ------------------------------------------------------------- search engines
async def sitemap(db: AsyncSession) -> str:
    """The public pages and every product that is on sale. Never a job post, a profile or anything signed-in."""
    base = get_settings().frontend_base_url.rstrip("/")
    stmt = (
        select(Listing.id, Listing.updated_at)
        .where(Listing.status == ListingStatus.ACTIVE, Listing.quantity > 0, SELLER_MAY_SELL)
        .order_by(Listing.created_at.desc())
        .limit(SITEMAP_LIMIT)
    )
    fixed = ("/", "/browse", "/universities", "/jobs", "/how-it-works", "/help", "/terms", "/privacy", "/community", "/refunds")
    pages = [(f"{base}{path}", None) for path in fixed]
    pages += [(f"{base}/listing/{i}", changed) for i, changed in (await db.execute(stmt)).all()]
    urls = "".join(
        f"<url><loc>{escape(loc)}</loc>{f'<lastmod>{changed.date().isoformat()}</lastmod>' if changed else ''}</url>" for loc, changed in pages
    )
    return f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>'


def robots() -> str:
    base = get_settings().frontend_base_url.rstrip("/")
    private = ("/api/", "/app", "/admin", "/shop", "/delivery", "/jobs/", "/login", "/register", "/recover", "/claim-email", "/change-password")
    return "\n".join(["User-agent: *", *(f"Disallow: {p}" for p in private), "Allow: /api/v1/media/", f"Sitemap: {base}/sitemap.xml", ""])
