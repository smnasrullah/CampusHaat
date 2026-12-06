"""Open to everyone, signed in or not: the job board's teasers and what search engines read. Deliberately no auth
dependency; the answers are the strict *PublicOut models (services/public_view.py)."""
import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, Query, Response

from app.api import guest
from app.core.config import get_settings
from app.core.deps import DB
from app.core.ratelimit import RateLimit
from app.models.enums import PostType
from app.schemas.public import PostingPublicDetailOut, PostingPublicPage
from app.services import public_view, search

router = APIRouter(prefix="/public", tags=["public"])


@router.get("/config", dependencies=[Depends(RateLimit(120, 60, "public-config"))])
async def public_config():
    """The few settings every page may read, signed in or not. No secrets; add a key only if a guest may see it."""
    return {"feedback_form_url": get_settings().feedback_form_url or None}


@router.get("/postings", response_model=PostingPublicPage, dependencies=[Depends(RateLimit(120, 60, "public-postings"))])
async def public_postings(
    db: DB,
    response: Response,
    q: str | None = Query(default=None, max_length=100),
    post_type: PostType | None = None,
    institution_id: uuid.UUID | None = None,
    min_budget: Decimal | None = Query(default=None, ge=0),
    max_budget: Decimal | None = Query(default=None, ge=0),
    sort: str | None = Query(default=None, pattern="^(relevance|newest|budget_high|budget_low)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=public_view.PAGE_SIZE),
):
    public_view.check_depth(page, page_size)
    filters = search.PostingFilters(
        q=q, post_type=post_type, institution_id=institution_id, min_budget=min_budget, max_budget=max_budget, sort=sort,
    )
    rows, total = await search.search_public_postings(db, filters, page, page_size)
    guest.cache_briefly(response)
    return {"items": await public_view.posting_cards(db, rows), "total": total, "page": page, "page_size": page_size}


@router.get("/postings/{posting_id}", response_model=PostingPublicDetailOut, dependencies=[Depends(RateLimit(120, 60, "public-posting"))])
async def public_posting(posting_id: uuid.UUID, db: DB):
    return await public_view.posting(db, posting_id)


@router.get("/sitemap.xml", dependencies=[Depends(RateLimit(30, 60, "sitemap"))])
async def sitemap(db: DB):
    return Response(await public_view.sitemap(db), media_type="application/xml", headers={"Cache-Control": "public, max-age=3600"})


@router.get("/robots.txt", dependencies=[Depends(RateLimit(60, 60, "robots"))])
async def robots():
    return Response(public_view.robots(), media_type="text/plain", headers={"Cache-Control": "public, max-age=3600"})
