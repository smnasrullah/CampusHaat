"""Answers for people without an account. These are written out field by field and never inherit from the members'
models, so a field added there cannot reach a guest by accident. tests/test_guest_access.py asserts the exact keys."""
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from app.models.enums import Condition, ListingKind, PostType
from app.schemas.api import ListingImageOut, NameOut, OpeningHours


class PostingPublicOut(BaseModel):
    id: uuid.UUID
    post_type: PostType
    title: str
    description_excerpt: str
    skills: list[str]
    budget_min: Decimal | None
    budget_max: Decimal | None
    institution_name: NameOut | None
    created_at: datetime
    proposal_count: Literal["0", "1–5", "5+"]


class PostingPublicDetailOut(PostingPublicOut):
    requires_login: Literal[True]


class PostingPublicPage(BaseModel):
    items: list[PostingPublicOut]
    total: int
    page: int
    page_size: int


class SellerPublicOut(BaseModel):
    first_name: str
    rating: float
    rating_count: int


class ListingPublicOut(BaseModel):
    id: uuid.UUID
    kind: ListingKind
    category_id: uuid.UUID | None
    title: str
    description: str
    condition: Condition
    price: Decimal
    quantity: int
    status: str
    institution_id: uuid.UUID | None
    department: str | None
    course_code: str | None
    author: str | None
    isbn: str | None
    edition: str | None
    publisher: str | None
    brand: str | None
    images: list[ListingImageOut]
    rating: float
    rating_count: int
    created_at: datetime
    institution: NameOut | None
    district: NameOut | None


class ListingPublicDetailOut(ListingPublicOut):
    seller: SellerPublicOut
    shop_slug: str | None = None  # the shop's public page (/store/…), when a shop sells it


class ShopPublicOut(BaseModel):
    slug: str
    name: str
    district: NameOut | None
    description: str | None
    opening_hours: OpeningHours | None
    rating: float
    rating_count: int
    items: list[ListingPublicOut]
    total: int
    page: int
    page_size: int
