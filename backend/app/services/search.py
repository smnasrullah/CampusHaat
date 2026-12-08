"""Search and filtering for listings and job postings.

Text matching on PostgreSQL, per normalised query word (all words must match):
  substring OR pg_trgm word similarity (typos), both on `search_doc` (title, author, ISBN, course code ...),
  or the whole query as full text on `search_body` (descriptions). All three have GIN indexes.
On SQLite (tests, quick local start): substring only, no typo tolerance.

Upgrade path if this stops being fast enough or ranking matters more: Meilisearch fed from the same normaliser.

Every search runs a fixed number of queries, whatever the number of results (tests/test_search.py).
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, ColumnElement, and_, case, false, func, literal, literal_column, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import Category, Listing, Posting, User
from app.models.enums import Condition, ListingKind, ListingStatus, PostStatus, PostType, Visibility
from app.services import postings
from app.services.geo import area_with_descendants
from app.services.search_text import normalize, tokens
from app.services.visibility import SELLER_MAY_SELL

MIN_FUZZY = 3  # shorter words have too few trigrams to compare


@dataclass
class ListingFilters:
    q: str | None = None
    kind: ListingKind | None = None
    condition: Condition | None = None
    new_or_used: str | None = None
    category_id: uuid.UUID | None = None
    institution_id: uuid.UUID | None = None
    area_id: uuid.UUID | None = None
    seller_id: uuid.UUID | None = None
    min_price: Decimal | None = None
    max_price: Decimal | None = None
    sort: str | None = None  # relevance (default with q) | newest (default) | price_asc | price_desc | rating


@dataclass
class PostingFilters:
    q: str | None = None
    post_type: PostType | None = None
    institution_id: uuid.UUID | None = None
    area_id: uuid.UUID | None = None
    min_budget: Decimal | None = None
    max_budget: Decimal | None = None
    remote_ok: bool | None = None
    mine: bool = False
    invited: bool = False  # open posts the user was invited to
    sort: str | None = None  # relevance (default with q) | newest (default) | budget_high | budget_low | deadline


async def _match(db: AsyncSession, model: Any, query: str, *, body: bool = True) -> tuple[ColumnElement[bool], list]:
    """(condition, best-first ordering) for a free-text query. body=False leaves descriptions out."""
    words = tokens(query)
    if not words:  # only punctuation: nothing can match
        return false(), []
    phrase = normalize(query)
    if db.bind is None or db.bind.dialect.name != "postgresql":
        fields = [model.search_doc, model.search_body] if body else [model.search_doc]
        cond = and_(*(or_(*(f.contains(w, autoescape=True) for f in fields)) for w in words))
        return cond, [case((model.search_title.contains(phrase, autoescape=True), 0), else_=1)]

    # the `<%` operator uses this setting; local to the transaction
    await db.execute(text("SELECT set_config('pg_trgm.word_similarity_threshold', :t, true)"), {"t": str(get_settings().search_similarity_threshold)})
    per_word = []
    for w in words:
        options = [model.search_doc.contains(w, autoescape=True)]
        if len(w) >= MIN_FUZZY and not w.isdigit():  # a mistyped number is a different number
            options.append(literal(w).op("<%", is_comparison=True, return_type=Boolean())(model.search_doc))
        per_word.append(or_(*options))
    simple = literal_column("'simple'")
    full_text = func.to_tsvector(simple, model.search_body).op("@@", is_comparison=True, return_type=Boolean())(func.plainto_tsquery(simple, " ".join(words)))
    order = [func.word_similarity(phrase, model.search_title).desc(), func.word_similarity(phrase, model.search_doc).desc()]
    return (or_(and_(*per_word), full_text) if body else and_(*per_word)), order


async def _page(db: AsyncSession, stmt, order: list, page: int, page_size: int) -> tuple[list, int]:
    total = (await db.execute(select(func.count()).select_from(stmt.order_by(None).subquery()))).scalar_one()
    rows = (await db.execute(stmt.order_by(*order).limit(page_size).offset((page - 1) * page_size))).scalars().all()
    return list(rows), total


async def _filtered_listings(db: AsyncSession, f: ListingFilters) -> tuple[Any, list]:
    """(what is for sale and matches every filter, best-first ordering of the text query)."""
    stmt = select(Listing).where(Listing.status == ListingStatus.ACTIVE, Listing.quantity > 0, SELLER_MAY_SELL)
    relevance: list = []
    if f.q and f.q.strip():
        cond, relevance = await _match(db, Listing, f.q)
        stmt = stmt.where(cond)
    if f.kind:
        stmt = stmt.where(Listing.kind == f.kind)
    if f.condition:
        stmt = stmt.where(Listing.condition == f.condition)
    if f.new_or_used == "new":
        stmt = stmt.where(Listing.condition == Condition.NEW)
    elif f.new_or_used == "used":
        stmt = stmt.where(Listing.condition != Condition.NEW)
    if f.category_id:  # a parent category includes its children
        children = select(Category.id).where(Category.parent_id == f.category_id)
        stmt = stmt.where(or_(Listing.category_id == f.category_id, Listing.category_id.in_(children)))
    if f.institution_id:
        stmt = stmt.where(Listing.institution_id == f.institution_id)
    if f.seller_id:
        stmt = stmt.where(Listing.seller_id == f.seller_id)
    if f.area_id:
        stmt = stmt.where(Listing.area_id.in_(await area_with_descendants(db, f.area_id)))
    if f.min_price is not None:
        stmt = stmt.where(Listing.price >= f.min_price)
    if f.max_price is not None:
        stmt = stmt.where(Listing.price <= f.max_price)
    return stmt, relevance


async def search_listings(db: AsyncSession, f: ListingFilters, page: int, page_size: int) -> tuple[list[Listing], int]:
    stmt, relevance = await _filtered_listings(db, f)
    newest = [Listing.created_at.desc()]
    sorts = {
        "newest": newest,
        "price_asc": [Listing.price.asc(), *newest],
        "price_desc": [Listing.price.desc(), *newest],
        "rating": [Listing.rating.desc(), *newest],
        "relevance": [*relevance, *newest],
    }
    sort = f.sort or ("relevance" if relevance else "newest")
    return await _page(db, stmt, [*sorts[sort], Listing.id], page, page_size)  # id: stable pages


async def listings_by_category(db: AsyncSession, f: ListingFilters, per_category: int) -> list[tuple[Category, int, list[Listing]]]:
    """(category, number of listings, newest of them) for every top-level category and child that has any, busiest
    first. A top-level category counts and shows its children's listings too. One ranked query for all of them."""
    categories = {c.id: c for c in (await db.execute(select(Category))).scalars()}
    stmt, _ = await _filtered_listings(db, f)
    newest = (Listing.created_at.desc(), Listing.id)
    ranked = (
        stmt.where(Listing.category_id.is_not(None))
        .with_only_columns(
            Listing.id.label("id"),
            func.row_number().over(partition_by=Listing.category_id, order_by=newest).label("position"),
            func.count().over(partition_by=Listing.category_id).label("total"),
        )
        .subquery()
    )
    # the newest N of a parent are always among the newest N of itself and of each child
    rows = (
        await db.execute(
            select(Listing, ranked.c.total).join(ranked, ranked.c.id == Listing.id).where(ranked.c.position <= per_category).order_by(*newest)
        )
    ).all()

    def sections_of(category_id: uuid.UUID) -> list[uuid.UUID]:
        parent_id = categories[category_id].parent_id
        return [category_id, parent_id] if parent_id else [category_id]

    totals: dict[uuid.UUID, int] = {}
    for category_id, total in {listing.category_id: total for listing, total in rows}.items():
        for section in sections_of(category_id):
            totals[section] = totals.get(section, 0) + total
    items: dict[uuid.UUID, list[Listing]] = {}
    for listing, _ in rows:  # already newest first
        for section in sections_of(listing.category_id):
            if len(items.setdefault(section, [])) < per_category:
                items[section].append(listing)

    def busiest_first(category_id: uuid.UUID) -> tuple:
        c = categories[category_id]
        return -totals[category_id], c.parent_id is not None, c.sort, c.name_en

    return [(categories[i], totals[i], items[i]) for i in sorted(totals, key=busiest_first)]


async def search_postings(db: AsyncSession, user: User, f: PostingFilters, page: int, page_size: int) -> tuple[list[Posting], int]:
    if f.mine:
        stmt = select(Posting).where(Posting.poster_id == user.id)
    else:
        stmt = select(Posting).where(Posting.status == PostStatus.OPEN, postings.visible_to(user))
        if f.invited:
            stmt = stmt.where(postings.invited_sql(user))
            if not postings.sees_beyond_public(user):
                stmt = stmt.where(false())
    return await _search_postings(db, stmt, f, page, page_size)


async def search_public_postings(db: AsyncSession, f: PostingFilters, page: int, page_size: int) -> tuple[list[Posting], int]:
    """The guest board: public open posts. Text is matched against titles and skills only; matching the description
    would let a guest rebuild the hidden part of it one guess at a time. (area, remote, mine, invited are ignored.)"""
    stmt = select(Posting).where(Posting.status == PostStatus.OPEN, Posting.visibility == Visibility.PUBLIC)
    guest = PostingFilters(q=f.q, post_type=f.post_type, institution_id=f.institution_id, min_budget=f.min_budget, max_budget=f.max_budget, sort=f.sort)
    return await _search_postings(db, stmt, guest, page, page_size, body=False)


async def _search_postings(db: AsyncSession, stmt, f: PostingFilters, page: int, page_size: int, *, body: bool = True) -> tuple[list[Posting], int]:
    relevance: list = []
    if f.q and f.q.strip():
        cond, relevance = await _match(db, Posting, f.q, body=body)
        stmt = stmt.where(cond)
    if f.post_type:
        stmt = stmt.where(Posting.post_type == f.post_type)
    if f.institution_id:
        stmt = stmt.where(Posting.institution_id == f.institution_id)
    if f.area_id:
        stmt = stmt.where(Posting.area_id.in_(await area_with_descendants(db, f.area_id)))
    if f.remote_ok is not None:
        stmt = stmt.where(Posting.remote_ok.is_(f.remote_ok))
    high = func.coalesce(Posting.budget_max, Posting.budget_min)
    low = func.coalesce(Posting.budget_min, Posting.budget_max)
    if f.min_budget is not None:  # the budget range reaches at least this
        stmt = stmt.where(high >= f.min_budget)
    if f.max_budget is not None:
        stmt = stmt.where(low <= f.max_budget)

    newest = [Posting.created_at.desc()]
    sorts = {
        "newest": newest,
        "relevance": [*relevance, *newest],
        "budget_high": [high.desc().nullslast(), *newest],
        "budget_low": [low.asc().nullslast(), *newest],
        "deadline": [Posting.deadline.asc().nullslast(), *newest],
    }
    sort = f.sort or ("relevance" if relevance else "newest")
    return await _page(db, stmt, [*sorts[sort], Posting.id], page, page_size)
