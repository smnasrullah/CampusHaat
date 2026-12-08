import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import JSON, CheckConstraint, Date, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint, Uuid, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, IdMixin, TimestampMixin, UTCDateTime, enum_type, utcnow
from app.models.enums import Condition, ListingKind, ListingStatus
from app.models.search import SearchColumns, searchable
from app.services.search_text import compact


class Category(Base, IdMixin):
    __tablename__ = "categories"

    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("categories.id"), nullable=True, index=True)
    kind: Mapped[ListingKind] = mapped_column(enum_type(ListingKind), index=True)
    name_en: Mapped[str] = mapped_column(String(120))
    name_bn: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(140), unique=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class Listing(Base, IdMixin, TimestampMixin, SearchColumns):
    """A book or instrument for sale (new or used). Seller is a user OR a shop."""

    __tablename__ = "listings"
    __table_args__ = (CheckConstraint("quantity >= 0", name="ck_listings_quantity_not_negative"),)

    seller_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    shop_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("shops.id"), nullable=True, index=True)
    kind: Mapped[ListingKind] = mapped_column(enum_type(ListingKind), index=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("categories.id"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(200), index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    condition: Mapped[Condition] = mapped_column(enum_type(Condition), index=True)
    price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[ListingStatus] = mapped_column(enum_type(ListingStatus), default=ListingStatus.ACTIVE, index=True)

    # who is this for? ("show me what is sold under my university")
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"), nullable=True, index=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    course_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True, index=True)  # pickup area

    # book fields
    author: Mapped[str | None] = mapped_column(String(200), nullable=True)
    isbn: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True)
    edition: Mapped[str | None] = mapped_column(String(60), nullable=True)
    publisher: Mapped[str | None] = mapped_column(String(160), nullable=True)
    # instrument fields / free attributes
    brand: Mapped[str | None] = mapped_column(String(120), nullable=True)
    attributes: Mapped[dict] = mapped_column(JSON, default=dict)
    rating: Mapped[float] = mapped_column(default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)
    # managed by services/listings.py
    sold_marked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)  # the seller said "sold"
    archived_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)  # deleted; restorable for a while
    archived_from: Mapped[str | None] = mapped_column(String(40), nullable=True)  # the status to restore
    removed_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)  # the admin's words, shown to the seller
    view_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    hidden_with_account: Mapped[bool] = mapped_column(default=False, server_default=false())  # paused by deactivating
    low_stock_at: Mapped[int | None] = mapped_column(Integer, nullable=True)  # the shop's "running low" level (services/stock.py)
    images: Mapped[list["ListingImage"]] = relationship(order_by="ListingImage.position", cascade="all, delete-orphan", lazy="selectin")


searchable(
    Listing,
    title=lambda x: x.title,
    # title, author, ISBN, course code (as typed and joined: "CSE 101" is also found as "cse101"), brand, publisher
    doc=lambda x: [x.title, x.author, compact(x.isbn), x.course_code, compact(x.course_code), x.brand, x.publisher],
    body=lambda x: x.description,
)


class ListingImage(Base, IdMixin):
    """A public photo of a listing. Keys point into the configured Storage; files are server-generated WebP."""

    __tablename__ = "listing_images"

    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(120), unique=True)
    thumb_key: Mapped[str] = mapped_column(String(120), unique=True)
    position: Mapped[int] = mapped_column(Integer)


class ListingViewDay(Base, IdMixin):
    """"This visitor already counted today": a keyed hash of day + listing + visitor, deleted after a day or two."""

    __tablename__ = "listing_view_days"
    __table_args__ = (UniqueConstraint("listing_id", "day", "visitor"),)

    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"))
    day: Mapped[date] = mapped_column(Date, index=True)
    visitor: Mapped[str] = mapped_column(String(64))


class StockMovement(Base):
    """Append-only: every change of a listing's quantity (written only by services/stock.py). The number id orders them."""

    __tablename__ = "stock_movements"
    __table_args__ = (Index("ix_stock_movements_listing_id", "listing_id", "id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"))
    change: Mapped[int] = mapped_column(Integer)
    quantity_after: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(20))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)  # None: the system
    order_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class CartItem(Base, IdMixin, TimestampMixin):
    __tablename__ = "cart_items"
    __table_args__ = (UniqueConstraint("user_id", "listing_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"))
    quantity: Mapped[int] = mapped_column(Integer, default=1)


class Wishlist(Base, IdMixin, TimestampMixin):
    __tablename__ = "wishlists"
    __table_args__ = (UniqueConstraint("user_id", "listing_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"))
