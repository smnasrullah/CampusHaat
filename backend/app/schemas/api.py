import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, computed_field, field_validator, model_validator

from app.core.storage import media_url
from app.models.enums import (
    AccountType,
    BudgetType,
    Condition,
    ConversationKind,
    DeliveryChannel,
    FeeBearer,
    Fulfillment,
    InstitutionKind,
    ListingKind,
    MilestonePayMethod,
    NotifyEvent,
    PayeeKind,
    PaymentMethod,
    PostType,
    Profession,
    ReportTarget,
    RequestState,
    ReviewContext,
    SupportReportCategory,
    SupportReportStatus,
    VehicleType,
    Visibility,
)


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ------------------------------------------------------------------ auth
# Which account a sign-in, reset or recovery is about. One person may hold one account of each type.
SignInType = Literal["user", "delivery", "shop", "admin"]


class DeliveryDetailsIn(BaseModel):
    """Sign-up of a delivery account. The address and the areas are visible to admins only."""

    vehicle: VehicleType
    base_area_id: uuid.UUID  # base district
    service_area_ids: list[uuid.UUID] = Field(min_length=1, max_length=64)  # districts served
    address: str = Field(min_length=8, max_length=500)


class ShopDetailsIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    address: str = Field(min_length=8, max_length=500)
    area_id: uuid.UUID  # district
    trade_license: str | None = Field(default=None, max_length=60)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)


class RegisterIn(BaseModel):
    """One sign-up form per account type (admin accounts are made by an admin only, so "admin" is refused here).
    user: profession + institution (+ department, batch); delivery: `delivery`; shop: `shop`."""

    account_type: Literal["user", "delivery", "shop"] = "user"
    email: EmailStr
    phone: str
    password: str = Field(min_length=10, max_length=128)
    full_name: str = Field(min_length=2, max_length=120)
    profession: Profession | None = None
    institution_id: uuid.UUID | None = None
    department: str | None = Field(default=None, max_length=120)
    batch_year: int | None = Field(default=None, ge=1990, le=2100)
    area_id: uuid.UUID | None = None
    delivery: DeliveryDetailsIn | None = None
    shop: ShopDetailsIn | None = None
    accept_terms: bool
    language: str = Field(default="bn", pattern="^(bn|en)$")  # language of the verification email

    @model_validator(mode="after")
    def _no_fields_of_another_type(self) -> "RegisterIn":
        """Details of another account type are refused (the required ones of this type: missing_for_type)."""
        student = (self.profession, self.institution_id, self.department, self.batch_year)
        if self.account_type != "user" and any(v is not None for v in student):
            raise ValueError(f"a {self.account_type} account has no student / teacher details")
        if self.account_type != "delivery" and self.delivery is not None:
            raise ValueError("only a delivery account has delivery details")
        if self.account_type != "shop" and self.shop is not None:
            raise ValueError("only a shop account has shop details")
        return self

    def missing_for_type(self) -> list[str]:
        """The fields this account type needs and the body lacks (answered as 422 `required` on each field)."""
        need = {"user": ("profession", "institution_id"), "delivery": ("delivery",), "shop": ("shop",)}[self.account_type]
        return [f for f in need if getattr(self, f) is None]

    @field_validator("department", "batch_year", "area_id", mode="before")
    @classmethod
    def _blank_is_not_given(cls, v: object) -> object:
        return (v.strip() or None) if isinstance(v, str) else v

    @field_validator("full_name", mode="before")
    @classmethod
    def _trimmed(cls, v: object) -> object:
        return v.strip() if isinstance(v, str) else v

    @field_validator("accept_terms")
    @classmethod
    def _terms(cls, v: bool) -> bool:
        if not v:
            raise ValueError("terms must be accepted")
        return v


class LoginIn(BaseModel):
    identifier: str = Field(min_length=3, max_length=254)  # email or phone
    password: str = Field(min_length=1, max_length=128)
    account_type: SignInType = "user"


class TotpSetupInfo(BaseModel):
    next: str = "totp_setup"
    setup_token: str
    totp_uri: str  # render as QR code in the frontend
    totp_secret: str  # manual-entry fallback


class MethodUse(BaseModel):
    key: str
    last_used_at: datetime | None = None


class MfaRequired(BaseModel):
    """Password accepted: prove it with ONE of these enrolled + enabled methods (or a backup code if you have TOTP)."""

    next: str = "verify"
    mfa_token: str
    methods: list[MethodUse] = []  # last used first
    default_method: str | None = None  # the most recently used one


class MethodSetupRequired(BaseModel):
    """Password accepted, but the account has no method yet and the authenticator app is switched off."""

    next: str = "method_setup"
    setup_token: str
    methods: list[str]


class TotpConfirmIn(BaseModel):
    setup_token: str
    code: str


class TotpLoginIn(BaseModel):
    mfa_token: str
    code: str = Field(min_length=6, max_length=20)  # 6-digit TOTP or backup code


class LoginVerifyIn(BaseModel):
    mfa_token: str = Field(max_length=2048)
    method: Literal["totp", "email_otp", "backup_code"]
    code: str = Field(min_length=6, max_length=20)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    must_change_password: bool = False
    backup_codes: list[str] | None = None  # only returned once, right after TOTP is confirmed
    replaced_account_type: str | None = None  # this sign-in ended the browser's session of another account (that type)


class PasswordResetIn(BaseModel):
    identifier: str = Field(max_length=254)
    account_type: SignInType = "user"
    method: Literal["totp", "email_otp", "backup_code"] = "totp"
    code: str = Field(min_length=6, max_length=20)  # authenticator code, email code or backup code
    new_password: str = Field(min_length=10, max_length=128)


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=10, max_length=128)


# --------------------------------------- registration (one verification method)
class RegistrationStarted(BaseModel):
    """Identical for every valid input: says nothing about whether the email/phone already has an account."""

    registration_token: str
    expires_at: datetime
    methods: list[str]  # the enabled verification methods, in VERIFICATION_METHODS order


class RegistrationTokenIn(BaseModel):
    registration_token: str = Field(min_length=10, max_length=2048)


class RegistrationMethodIn(RegistrationTokenIn):
    method: str = Field(min_length=1, max_length=20)


class RegistrationCodeIn(RegistrationTokenIn):
    code: str = Field(min_length=6, max_length=8)


class TotpEnrolInfo(BaseModel):
    totp_uri: str  # render as QR code
    totp_secret: str  # manual-entry fallback


class EmailOtpSent(BaseModel):
    resend_after: int


class MethodInfo(BaseModel):
    key: str
    enabled: bool


class MethodsOut(BaseModel):
    methods: list[MethodInfo]


class EmailClaimStartIn(BaseModel):
    email: EmailStr
    account_type: Literal["user", "delivery", "shop"] = "user"


class EmailClaimVerifyIn(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=8)
    account_type: Literal["user", "delivery", "shop"] = "user"


class EmailOtpSendIn(BaseModel):
    """signup: registration_token. login: mfa_token. password_reset: identifier (always the same answer)."""

    purpose: Literal["signup", "login", "password_reset"]
    registration_token: str | None = Field(default=None, min_length=10, max_length=2048)
    mfa_token: str | None = Field(default=None, max_length=2048)
    identifier: str | None = Field(default=None, min_length=3, max_length=254)
    account_type: SignInType = "user"  # password_reset: which account of that identifier

    @model_validator(mode="after")
    def _reset_needs_identifier(self) -> "EmailOtpSendIn":
        if self.purpose == "password_reset" and not (self.identifier or "").strip():
            raise ValueError("identifier is required for password_reset")
        return self


# ------------------------------------------- security settings (/me/verification)
class MethodStatus(BaseModel):
    key: str
    enabled: bool  # switched on in VERIFICATION_METHODS
    enrolled: bool  # this user set it up (and did not remove it)
    enrolled_at: datetime | None = None
    last_used_at: datetime | None = None


class VerificationOverview(BaseModel):
    """The caller's own methods. Never a secret, a code or a hash."""

    methods: list[MethodStatus]  # every known method, KNOWN_METHODS order
    email_verified: bool
    verified_via: str | None
    backup_codes_left: int


class MeEmailOtpSendIn(BaseModel):
    purpose: Literal["enrol", "sensitive_action"]


class CodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=8)


class StepUpIn(BaseModel):
    """Proof with a method the caller enrolled (a fresh code of it). Backup codes are not step-up proof."""

    proof_method: Literal["totp", "email_otp"]
    code: str = Field(min_length=6, max_length=8)


class RemoveMethodIn(BaseModel):
    # backup_code is accepted by the schema only so the service can refuse it with a clear code
    proof_method: Literal["totp", "email_otp", "backup_code"]
    code: str = Field(min_length=6, max_length=20)


class MeTotpConfirmIn(BaseModel):
    setup_token: str = Field(min_length=10, max_length=2048)
    code: str = Field(min_length=6, max_length=8)


class BackupCodesOut(BaseModel):
    backup_codes: list[str] | None = None  # shown once; None = the user still had unused codes


class MethodSetupSendIn(BaseModel):
    setup_token: str = Field(min_length=10, max_length=2048)


class MethodSetupConfirmIn(MethodSetupSendIn):
    code: str = Field(min_length=6, max_length=8)


class LinkTokenIn(BaseModel):
    token: str = Field(min_length=20, max_length=128)


# ----------------------------------------------------- recovery / 2FA reset
class RecoveryStartIn(BaseModel):
    identifier: str = Field(min_length=3, max_length=254)
    account_type: Literal["user", "delivery", "shop"] = "user"  # admins are reset by another admin


class RecoveryVerifyIn(BaseModel):
    token: str = Field(min_length=20, max_length=128)  # the recovery token from /recovery/start, or from the email link
    # delivery / shop accounts: the approved NID. user accounts have none: password (+ email) and an admin decide.
    nid_number: str | None = Field(default=None, min_length=10, max_length=30)
    password: str = Field(min_length=1, max_length=128)


class RecoveryCompleteIn(BaseModel):
    token: str = Field(min_length=20, max_length=128)
    password: str = Field(min_length=1, max_length=128)


class ReenrolStartIn(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=20)  # current authenticator code or a backup code


class RecoveryAdminOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    full_name: str
    status: str
    factors: dict
    account_status: str
    account_created_at: datetime
    last_login_at: datetime | None
    ip: str | None
    user_agent: str | None
    created_at: datetime
    usable_after: datetime | None


# ------------------------------------------------------------------ sessions
class SessionOut(BaseModel):
    id: uuid.UUID
    device: str
    ip: str | None
    created_at: datetime
    last_seen_at: datetime
    current: bool


class RevokeAllIn(BaseModel):
    keep_current: bool = True


class ProfileOut(ORM):
    profession: Profession | None
    institution_id: uuid.UUID | None
    department: str | None
    batch_year: int | None
    area_id: uuid.UUID | None
    bio: str | None
    skills: list[str]
    language: str
    theme: str
    avatar_key: str | None = Field(default=None, exclude=True)

    @computed_field
    @property
    def avatar_url(self) -> str | None:
        return media_url(self.avatar_key) if self.avatar_key else None


class MeOut(BaseModel):
    id: uuid.UUID
    email: str
    phone: str
    full_name: str
    username: str | None = None
    status: str
    account_type: str
    approval_status: str | None = None  # delivery / shop: the admin's decision on the account (pending/approved/...)
    must_change_password: bool
    kyc_deadline: datetime | None
    email_verified: bool = False
    profile: ProfileOut | None
    rating_as_seller: float
    rating_as_buyer: float
    rating_count: int


class ProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    username: str | None = Field(default=None, pattern="^[a-z][a-z0-9_]{2,29}$")  # null removes it
    department: str | None = Field(default=None, max_length=120)
    bio: str | None = Field(default=None, max_length=1000)
    skills: list[str] | None = Field(default=None, max_length=30)
    area_id: uuid.UUID | None = None
    language: str | None = Field(default=None, pattern="^(bn|en)$")
    theme: str | None = Field(default=None, pattern="^(light|dark|system)$")
    institution_id: uuid.UUID | None = None  # user accounts, once in 30 days; null leaves it


class LeaveIn(BaseModel):
    """Deactivating or asking for deletion: the password and a fresh code of an enrolled method."""

    password: str = Field(min_length=1, max_length=200)
    proof_method: Literal["totp", "email_otp"] = "totp"
    code: str = Field(min_length=6, max_length=8)


# ------------------------------------------------------------ geo/catalog
class AreaOut(ORM):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    level: int
    name_en: str
    name_bn: str | None
    slug: str


class NameOut(BaseModel):
    name_en: str
    name_bn: str | None = None


class InstitutionOut(ORM):
    id: uuid.UUID
    name_en: str
    name_bn: str | None
    short_name: str | None
    kind: str
    city: str | None
    area_id: uuid.UUID | None
    slug: str
    website: str | None
    district: NameOut | None = None  # filled by the public endpoints


class InstitutionIn(BaseModel):
    name_en: str
    name_bn: str | None = None
    short_name: str | None = None
    kind: InstitutionKind
    city: str | None = None
    area_id: uuid.UUID | None = None
    website: str | None = Field(default=None, max_length=200, pattern=r"^https?://\S+$")


class CategoryOut(ORM):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    kind: ListingKind
    name_en: str
    name_bn: str
    slug: str


class ListingIn(BaseModel):
    kind: ListingKind
    category_id: uuid.UUID | None = None
    title: str = Field(min_length=3, max_length=200)
    description: str = Field(default="", max_length=5000)
    condition: Condition
    price: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    quantity: int = Field(default=1, ge=1, le=1000)
    institution_id: uuid.UUID | None = None
    department: str | None = Field(default=None, max_length=120)
    course_code: str | None = Field(default=None, max_length=40)
    area_id: uuid.UUID | None = None
    author: str | None = Field(default=None, max_length=200)
    isbn: str | None = Field(default=None, max_length=20)
    edition: str | None = Field(default=None, max_length=60)
    publisher: str | None = Field(default=None, max_length=160)
    brand: str | None = Field(default=None, max_length=120)
    attributes: dict = Field(default_factory=dict)


class ListingUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    price: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    quantity: int | None = Field(default=None, ge=0, le=1000)
    expected_quantity: int | None = Field(default=None, ge=0)  # the stock the screen showed (409 stock_changed)
    low_stock_at: int | None = Field(default=None, ge=0, le=1000)  # null: the default level
    condition: Condition | None = None
    status: str | None = Field(default=None, pattern="^(active|paused)$")
    # optional details: sending null clears them
    category_id: uuid.UUID | None = None
    institution_id: uuid.UUID | None = None
    department: str | None = Field(default=None, max_length=120)
    course_code: str | None = Field(default=None, max_length=40)
    area_id: uuid.UUID | None = None
    author: str | None = Field(default=None, max_length=200)
    isbn: str | None = Field(default=None, max_length=20)
    edition: str | None = Field(default=None, max_length=60)
    publisher: str | None = Field(default=None, max_length=160)
    brand: str | None = Field(default=None, max_length=120)


class ListingImageOut(ORM):
    id: uuid.UUID
    position: int
    key: str = Field(exclude=True)
    thumb_key: str = Field(exclude=True)

    @computed_field
    @property
    def url(self) -> str:
        return media_url(self.key)

    @computed_field
    @property
    def thumb_url(self) -> str:
        return media_url(self.thumb_key)


class ImageOrderIn(BaseModel):
    image_ids: list[uuid.UUID] = Field(min_length=1, max_length=6)


class ListingOut(ORM):
    id: uuid.UUID
    seller_id: uuid.UUID
    shop_id: uuid.UUID | None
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
    area_id: uuid.UUID | None
    author: str | None
    isbn: str | None
    edition: str | None
    publisher: str | None
    brand: str | None
    attributes: dict
    images: list[ListingImageOut]
    rating: float
    rating_count: int
    created_at: datetime


class MyListingOut(ListingOut):
    """A listing as its seller sees it."""

    updated_at: datetime
    view_count: int
    orders_count: int
    open_orders: int
    wishlist_count: int
    removed_reason: str | None = None
    archived_at: datetime | None = None
    low_stock_at: int | None = None


class MyListingsSummary(BaseModel):
    active: int
    stock_value: Decimal
    orders_in_progress: int
    needs_attention: int


class MyListingsOut(BaseModel):
    items: list[MyListingOut]
    total: int
    page: int
    page_size: int
    summary: MyListingsSummary


class ListingBulkIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=50)
    action: str = Field(pattern="^(pause|resume|mark_sold|delete)$")


class ListingBulkResult(BaseModel):
    id: uuid.UUID
    ok: bool
    code: str | None


class ListingBulkOut(BaseModel):
    results: list[ListingBulkResult]


class ListingRemoveIn(BaseModel):
    reason: str = Field(min_length=5, max_length=500)


class CartQuantityIn(BaseModel):
    quantity: int = Field(ge=1, le=100)


class ListingCardOut(ListingOut):
    """A listing in a list: also names the university it is for and the district it is in."""

    institution: NameOut | None = None
    district: NameOut | None = None


class CategorySectionOut(BaseModel):
    category: CategoryOut
    total: int
    items: list[ListingCardOut]


class CartLineOut(BaseModel):
    quantity: int
    listing: ListingOut


class Page(BaseModel):
    items: list
    total: int
    page: int
    page_size: int


# ---------------------------------------------------------------- orders
class OrderItemIn(BaseModel):
    listing_id: uuid.UUID
    quantity: int = Field(default=1, ge=1, le=100)


class OrderIn(BaseModel):
    items: list[OrderItemIn] = Field(min_length=1, max_length=50)
    fulfillment: Fulfillment
    item_payment_method: PaymentMethod
    drop_area_id: uuid.UUID | None = None
    drop_address: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=500)


class OrderItemOut(ORM):
    listing_id: uuid.UUID
    title_snapshot: str
    unit_price: Decimal
    quantity: int


class OrderEventOut(ORM):
    from_status: str | None
    to_status: str
    note: str | None
    created_at: datetime
    actor_id: uuid.UUID | None


class OrderOut(ORM):
    id: uuid.UUID
    order_no: str
    buyer_id: uuid.UUID
    seller_id: uuid.UUID
    shop_id: uuid.UUID | None
    courier_id: uuid.UUID | None
    status: str
    fulfillment: Fulfillment
    item_payment_method: PaymentMethod
    items_total: Decimal
    delivery_fee: Decimal
    commission_percent: Decimal
    released_at: datetime | None
    pickup_area_id: uuid.UUID | None
    drop_area_id: uuid.UUID | None
    buyer_note: str | None
    selected_offer_id: uuid.UUID | None
    created_at: datetime
    items: list[OrderItemOut]
    events: list[OrderEventOut]
    courier_net: Decimal | None = None  # for the courier of the order only: the fee less the platform's cut


Clock = Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]


class CourierProfileIn(BaseModel):
    """What a courier may change after sign-up. The home address and base district stay with the NID check."""

    model_config = ConfigDict(extra="forbid")

    vehicle: VehicleType | None = None
    service_area_ids: list[uuid.UUID] | None = Field(default=None, min_length=1, max_length=64)
    work_days: list[Annotated[int, Field(ge=0, le=6)]] | None = Field(default=None, max_length=7)
    work_start: Clock | None = None  # both, or both null (no hours)
    work_end: Clock | None = None

    @model_validator(mode="after")
    def _hours(self):
        if ("work_start" in self.model_fields_set) != ("work_end" in self.model_fields_set) or (self.work_start is None) != (self.work_end is None):
            raise ValueError("send work_start and work_end together")
        if self.work_start is not None and self.work_start == self.work_end:
            raise ValueError("the working hours are empty")
        return self


class CourierMeOut(BaseModel):
    available: bool
    on_duty: bool
    rating: float
    completed_count: int
    vehicle: str
    base_area_id: uuid.UUID
    service_area_ids: list[str]
    work_days: list[int]
    work_start: str | None
    work_end: str | None
    rules_version_ack: int
    rules_version_current: int


class AddressOut(BaseModel):
    address: str


class DeliveredIn(BaseModel):
    """Proof of handoff: the buyer's 4-digit code, or why there is none. Exactly one."""

    code: str | None = Field(default=None, pattern=r"^\d{4}$")
    no_code_reason: str | None = Field(default=None, min_length=3, max_length=200)


class HandoffCodeOut(BaseModel):
    code: str


class OpeningHours(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: list[Annotated[int, Field(ge=0, le=6)]] = Field(min_length=1, max_length=7)  # 0 = Monday
    open: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    close: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


class ShopProfileIn(BaseModel):
    """What a shop may change by itself; anything else sent is refused, not ignored."""

    model_config = ConfigDict(extra="forbid")

    description: str | None = Field(default=None, max_length=2000)
    opening_hours: OpeningHours | None = None  # null clears them
    accept_within_minutes: int | None = Field(default=None, ge=5, le=1440)


class ShopProfileOut(BaseModel):
    name: str
    slug: str
    description: str | None
    address: str
    area_id: uuid.UUID | None
    has_trade_license: bool
    approval_status: str
    approval_reason: str | None
    opening_hours: OpeningHours | None
    accept_within_minutes: int
    rating: float
    rating_count: int


class StockLevelOut(BaseModel):
    id: uuid.UUID
    title: str
    status: str
    price: Decimal
    quantity: int
    low_stock_at: int | None  # the shop's own level, if it set one
    level: int
    low: bool


class StockLevelsOut(BaseModel):
    items: list[StockLevelOut]
    total: int
    page: int
    page_size: int
    default_level: int


class StockMovementOut(BaseModel):
    change: int
    quantity_after: int
    reason: str
    by: str  # you | buyer | admin | system
    order_id: uuid.UUID | None
    order_no: str | None
    at: datetime


class StockHistoryOut(BaseModel):
    title: str
    quantity: int
    items: list[StockMovementOut]


class ShopCategoryOut(BaseModel):
    category_id: uuid.UUID | None
    name_en: str | None
    name_bn: str | None
    total: int
    on_sale: int


class CsvErrorOut(BaseModel):
    row: int
    column: str
    code: str


class CsvReportOut(BaseModel):
    create: int
    update: int
    unchanged: int
    errors: list[CsvErrorOut]


class SalesPointOut(BaseModel):
    date: date
    orders: int
    revenue: Decimal


class SoldItemOut(BaseModel):
    listing_id: uuid.UUID
    title: str
    units: int
    revenue: Decimal


class CustomerOut(BaseModel):
    first_name: str
    orders: int


class CustomersOut(BaseModel):
    total: int
    repeat: int
    top: list[CustomerOut]  # those who came back


class ShopInsightsOut(BaseModel):
    days: int
    by: str
    revenue: Decimal
    orders: int
    series: list[SalesPointOut]
    by_status: dict[str, int]
    top_items: list[SoldItemOut]
    customers: CustomersOut
    prep_minutes: int | None
    prep_orders: int


class ShopOrderOut(OrderOut):
    buyer_first_name: str = ""


class ShopQueueOut(BaseModel):
    orders: list[ShopOrderOut]
    accept_within_minutes: int


class ShopHistoryOut(BaseModel):
    items: list[ShopOrderOut]
    total: int
    page: int
    page_size: int


class LocalNameOut(ORM):
    name_en: str
    name_bn: str | None = None


class FeeHintOut(BaseModel):
    """What couriers were actually paid between these two areas: the middle half, never single fees."""

    low: Decimal
    high: Decimal


class MyOfferOut(BaseModel):
    id: uuid.UUID
    fee: Decimal
    eta_minutes: int
    note: str | None
    state: str  # sent | selected | not_picked | withdrawn | closed


class CourierItemOut(ORM):
    title_snapshot: str
    quantity: int


class CourierRequestOut(ORM):
    """An order open for offers, as any courier in the area sees it: what, how much, from and to which area. No
    people, notes, addresses, history or listing ids (those lead to the seller)."""

    id: uuid.UUID
    order_no: str
    status: str
    fulfillment: Fulfillment
    item_payment_method: PaymentMethod
    items_total: Decimal
    pickup_area_id: uuid.UUID | None
    drop_area_id: uuid.UUID | None
    created_at: datetime
    items: list[CourierItemOut]
    categories: list[LocalNameOut] = []
    my_offer: MyOfferOut | None = None
    fee_hint: FeeHintOut | None = None


class MyOfferRowOut(MyOfferOut):
    order_id: uuid.UUID
    order_no: str
    pickup_area_id: uuid.UUID | None
    drop_area_id: uuid.UUID | None
    items: list[CourierItemOut]
    created_at: datetime


class ReasonIn(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


class OfferIn(BaseModel):
    fee: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    eta_minutes: int = Field(gt=0, le=60 * 24 * 7)
    note: str | None = Field(default=None, max_length=300)


class OfferOut(ORM):
    id: uuid.UUID
    order_id: uuid.UUID
    courier_id: uuid.UUID
    fee: Decimal
    eta_minutes: int
    note: str | None
    status: str
    courier_name: str | None = None  # first name only (privacy)
    courier_rating: float | None = None
    courier_deliveries: int | None = None


class FeePaymentIn(BaseModel):
    method: PaymentMethod
    sender_number: str
    trx_id: str = Field(min_length=6, max_length=40, pattern=r"^[A-Za-z0-9]+$")


class PaymentOut(ORM):
    id: uuid.UUID
    order_id: uuid.UUID | None
    purpose: str
    method: PaymentMethod
    amount: Decimal
    fee_amount: Decimal
    items_amount: Decimal
    trx_id: str | None
    status: str
    reject_reason: str | None = None
    verified_at: datetime | None = None
    created_at: datetime
    channel: str = "manual"
    gateway_status: str | None = None  # "mismatch" / "completed_after_failure" = waiting for an admin


class DisputeCompleteIn(BaseModel):
    """Why the dispute is rejected and the order completes: kept on the order's timeline and in the audit log."""
    reason: str = Field(min_length=3, max_length=500)


class RejectedTrxOut(BaseModel):
    trx_id: str | None
    reason: str | None
    at: datetime


class AdminPaymentOut(PaymentOut):
    """A row of the admin's payment queue: whose payment, for which order, and what was rejected before on it."""
    order_no: str | None = None
    payer_name: str
    earlier_rejections: list[RejectedTrxOut] = []


class GatewayCheckoutIn(BaseModel):
    method: PaymentMethod


class GatewayCheckoutOut(BaseModel):
    payment: PaymentOut
    redirect_url: str


class GatewayReturnIn(BaseModel):
    """What the provider appended to our callback URL (bKash: ?paymentID=...&status=success|failure|cancel)."""

    payment_ref: str = Field(min_length=4, max_length=100, pattern=r"^[A-Za-z0-9_\-]+$")
    status: Literal["success", "failure", "cancel"]


class PaymentMethodOut(BaseModel):
    method: PaymentMethod
    mode: Literal["manual", "api"]
    number: str | None  # platform wallet to send to (manual mode only)


class PayoutOut(ORM):
    id: uuid.UUID
    payee_id: uuid.UUID
    payee_kind: PayeeKind
    amount: Decimal
    method: PaymentMethod
    status: str
    trx_id: str
    paid_at: datetime
    failed_at: datetime | None = None  # the money never arrived and the amount is owed again


class AdminPayoutOut(PayoutOut):
    failed_reason: str | None = None  # admin-only: may be internal


class PayoutFailIn(BaseModel):
    """The payout never arrived. Always needs the admin's authenticator code."""
    reason: str = Field(min_length=3, max_length=500)
    totp_code: str = Field(min_length=6, max_length=8)


TrxId = Annotated[str, Field(min_length=6, max_length=40, pattern=r"^[A-Za-z0-9]+$")]
Money = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]


class PayoutRecordIn(BaseModel):
    """totp_code: needed when this payout takes the payee's last 24 h to ADMIN_PAYOUT_STEPUP_AMOUNT or more."""

    payee_id: uuid.UUID
    payee_kind: PayeeKind
    amount: Money
    trx_id: TrxId
    totp_code: str | None = Field(default=None, min_length=6, max_length=8)


class PayoutDueOut(BaseModel):
    payee_id: uuid.UUID
    payee_kind: PayeeKind
    payee_name: str
    balance: Decimal
    method: PaymentMethod | None
    receiver_number: str | None


class PayoutAccountIn(BaseModel):
    method: PaymentMethod
    number: str = Field(min_length=10, max_length=20)
    verify_method: Literal["totp", "email_otp"] = "totp"
    totp_code: str = Field(min_length=6, max_length=8)  # the code of verify_method (rename: docs/09 follow-up)


class PayoutAccountOut(BaseModel):
    method: PaymentMethod
    number: str  # masked
    confirmed_at: datetime


class EarningJobOut(BaseModel):
    order_id: uuid.UUID
    order_no: str
    completed_at: datetime | None
    fee: Decimal
    platform_cut: Decimal
    net: Decimal


class CourierEarningsOut(BaseModel):
    earned: Decimal  # everything released to me, net
    pending: Decimal  # released, not yet paid out
    held: Decimal  # delivered, waiting for confirmation or the dispute window
    paid: Decimal
    rating: float
    completed_count: int
    jobs: list[EarningJobOut]
    payouts: list[PayoutOut]


class WalletOut(BaseModel):
    courier_balance: Decimal
    seller_balance: Decimal
    payout_minimum: Decimal
    payout_account: PayoutAccountOut | None
    payouts: list[PayoutOut]


class RefundIn(BaseModel):
    item_refund: Money = Decimal("0")
    fee_bearer: FeeBearer
    reason: str = Field(min_length=3, max_length=500)


class RefundPayIn(BaseModel):
    trx_id: TrxId


class RefundOut(ORM):
    id: uuid.UUID
    order_id: uuid.UUID
    from_status: str
    status: str
    item_refund: Decimal
    fee_bearer: FeeBearer
    buyer_amount: Decimal
    reason: str
    reject_reason: str | None
    method: PaymentMethod | None
    trx_id: str | None
    created_at: datetime
    approved_at: datetime | None
    paid_at: datetime | None
    gateway_refund: bool = False  # the payment came through a provider API: the refund can be sent by API


class OrderMoneyOut(BaseModel):
    """Money view of one order for its participants. Amounts only; no phone numbers."""

    amount_due: Decimal  # what the buyer pays the platform (fee, + item price for escrow)
    fee: Decimal
    items_via_platform: Decimal
    held: Decimal
    released_at: datetime | None
    payments: list[PaymentOut]  # buyer and admin only
    refunds: list[RefundOut]
    my_earning: Decimal | None  # courier / seller: their released share of this order
    release_after_hours: int  # DELIVERED + this with no dispute -> released


# -------------------------------------------------------- kyc / applications
class RejectIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class CreateAdminIn(BaseModel):
    email: EmailStr
    phone: str
    full_name: str
    totp_code: str  # the *creating* admin re-authenticates with their own authenticator code


class AdminCodeIn(BaseModel):
    """An admin's authenticator code, needed only when the action requires it (403 step_up_required without one)."""

    totp_code: str | None = Field(default=None, min_length=6, max_length=8)


class BlockIn(AdminCodeIn):
    reason: str = Field(min_length=3, max_length=500)
    status: str = Field(default="blocked", pattern="^(blocked|suspended)$")


class VerificationResetIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    totp_code: str = Field(min_length=6, max_length=8)  # the admin's own authenticator code (step-up)


class EmailClaimApproveIn(BaseModel):
    totp_code: str = Field(min_length=6, max_length=8)  # the admin's own authenticator code (step-up)


class AdminMethodOut(BaseModel):
    key: str
    enrolled_at: datetime | None
    last_used_at: datetime | None
    disabled_at: datetime | None


class AdminVerificationOut(BaseModel):
    """A user's verification methods as an admin sees them: no secret, hash, code or address."""

    verified_via: str | None
    email_verified_at: datetime | None
    methods: list[AdminMethodOut]


class EmailClaimAdminOut(BaseModel):
    id: uuid.UUID
    email: str  # masked (mask_email), never the full address
    status: str
    ip: str | None
    created_at: datetime
    reviewed_at: datetime | None
    reject_reason: str | None
    target_user_id: uuid.UUID
    target_full_name: str
    target_status: str
    target_created_at: datetime
    target_last_login_at: datetime | None
    target_verified_via: str | None
    has_open_business: bool  # open orders / contracts / postings or money held: approval is refused until settled


# -------------------------------------------------------------- jobs
def clean_skills(values: list[str]) -> list[str]:
    """Trimmed, no blanks, no case-only duplicates."""
    out: dict[str, str] = {}
    for v in values:
        v = " ".join(v.split())
        if len(v) > 40:
            raise ValueError("a skill is at most 40 characters")
        if v:
            out.setdefault(v.casefold(), v)
    return list(out.values())


class InviteIn(BaseModel):
    """One person to invite: by public username, or by email address."""

    username: str | None = Field(default=None, min_length=3, max_length=31)
    email: EmailStr | None = None

    @model_validator(mode="after")
    def _one(self):
        if (self.username is None) == (self.email is None):
            raise ValueError("give a username or an email")
        return self


class InviteOut(BaseModel):
    id: uuid.UUID
    kind: str  # username | email
    label: str  # @username, or the masked address
    name: str | None


class UserLookupOut(BaseModel):
    username: str
    name: str


class PostingIn(BaseModel):
    post_type: PostType
    visibility: Visibility = Visibility.PUBLIC
    title: str = Field(min_length=5, max_length=200)
    description: str = Field(min_length=20, max_length=8000)
    skills: list[str] = Field(default_factory=list, max_length=20)
    budget_type: BudgetType = BudgetType.FIXED
    budget_min: Decimal | None = Field(default=None, ge=0)
    budget_max: Decimal | None = Field(default=None, ge=0)
    deadline: datetime | None = None
    remote_ok: bool = True
    area_id: uuid.UUID | None = None
    team_size: int = Field(default=1, ge=1, le=50)
    invites: list[InviteIn] = Field(default_factory=list, max_length=50)

    _skills = field_validator("skills")(clean_skills)


class PostingOut(ORM):
    id: uuid.UUID
    poster_id: uuid.UUID
    post_type: PostType
    visibility: Visibility
    title: str
    description: str
    skills: list[str]
    budget_type: BudgetType
    budget_min: Decimal | None
    budget_max: Decimal | None
    deadline: datetime | None
    institution_id: uuid.UUID | None
    remote_ok: bool
    team_size: int
    status: str
    created_at: datetime


class ProposalIn(BaseModel):
    cover_letter: str = Field(min_length=20, max_length=5000)
    bid_amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    eta_days: int = Field(gt=0, le=365)


class ProposalOut(ORM):
    id: uuid.UUID
    posting_id: uuid.UUID
    freelancer_id: uuid.UUID
    cover_letter: str
    bid_amount: Decimal
    eta_days: int
    status: str
    created_at: datetime
    freelancer_name: str
    freelancer_username: str | None
    freelancer_rating: float
    contract_id: uuid.UUID | None


class SentProposalOut(ProposalOut):
    posting_title: str
    posting_status: str
    poster_name: str
    can_open: bool


class PostingDetailOut(PostingOut):
    poster_name: str
    hired: int  # filled places out of team_size
    invited_me: bool
    my_proposal: ProposalOut | None


class JobFilters(BaseModel):
    """What the job board can filter on; a saved search is a name plus these."""

    q: str | None = Field(default=None, max_length=100)
    post_type: PostType | None = None
    institution_id: uuid.UUID | None = None
    area_id: uuid.UUID | None = None
    min_budget: Decimal | None = Field(default=None, ge=0)
    max_budget: Decimal | None = Field(default=None, ge=0)
    sort: str | None = Field(default=None, pattern="^(relevance|newest|budget_high|budget_low|deadline)$")


class SavedSearchIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    filters: JobFilters


class SavedSearchOut(ORM):
    id: uuid.UUID
    name: str
    filters: JobFilters


class ContractOut(ORM):
    id: uuid.UUID
    posting_id: uuid.UUID
    client_id: uuid.UUID
    freelancer_id: uuid.UUID
    amount: Decimal
    status: str


class ContractSummaryOut(ContractOut):
    created_at: datetime
    title: str
    client_name: str
    freelancer_name: str
    milestones: dict[str, int]  # status -> count


class MilestoneIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    due_date: datetime | None = None


class MilestonePayIn(BaseModel):
    method: MilestonePayMethod
    trx_id: str | None = Field(default=None, max_length=40, pattern=r"^[A-Za-z0-9\-]*$")


class WorkFileOut(BaseModel):
    name: str
    size: int


class SubmissionOut(BaseModel):
    id: uuid.UUID
    note: str
    created_at: datetime
    files: list[WorkFileOut]


class MilestoneOut(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    amount: Decimal
    due_date: datetime | None
    status: str
    proposed_by: str | None  # client | freelancer
    approved_at: datetime | None
    paid_method: str | None
    paid_trx_id: str | None
    paid_at: datetime | None
    payment_confirmed_at: datetime | None
    submissions: list[SubmissionOut]


class ContractEventOut(BaseModel):
    action: str
    actor: str | None  # client | freelancer | admin
    milestone_id: uuid.UUID | None
    note: str | None
    created_at: datetime


class DisputeOut(BaseModel):
    opened_at: datetime
    opened_by: str | None
    reason: str | None
    resolution_note: str | None
    mine: bool


class ContractReviewOut(BaseModel):
    rating: int
    comment: str | None
    reviewer_name: str | None
    mine: bool
    created_at: datetime


class ContractWorkspaceOut(ContractSummaryOut):
    my_role: str | None  # client | freelancer; null in the admin view
    conversation_id: uuid.UUID | None
    closed_at: datetime | None
    dispute: DisputeOut | None
    agreed_total: Decimal
    paid_total: Decimal  # confirmed by the freelancer
    can_close: bool
    can_cancel: bool
    milestone_list: list[MilestoneOut]
    events: list[ContractEventOut]
    reviews: list[ContractReviewOut]


class NoteIn(BaseModel):
    """A reason the other side (or an admin) will read."""

    reason: str = Field(min_length=3, max_length=2000)


class ContractResolveIn(BaseModel):
    outcome: str = Field(pattern="^(resume|complete|cancel)$")
    note: str = Field(min_length=3, max_length=2000)


# ----------------------------------------------------- social / support
CLIENT_MSG_ID = r"^[A-Za-z0-9_-]{8,64}$"


class StartConversationIn(BaseModel):
    other_user_id: uuid.UUID
    kind: ConversationKind = ConversationKind.DIRECT
    context_id: uuid.UUID | None = None
    first_message: str | None = Field(default=None, max_length=2000)
    client_msg_id: str | None = Field(default=None, pattern=CLIENT_MSG_ID)


class MessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)
    client_msg_id: str | None = Field(default=None, pattern=CLIENT_MSG_ID)  # a retry with the same id returns the first message
    reply_to_id: uuid.UUID | None = None


class MessageEditIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


class QuoteOut(BaseModel):
    id: uuid.UUID
    sender_id: uuid.UUID | None
    from_admin: bool = False
    body: str  # at most 200 characters; "" when removed
    attachment_count: int = 0
    deleted: bool = False


class MessageOut(BaseModel):
    """Built by services/chat.py after decrypting (never from the row directly: the row holds only ciphertext)."""

    id: uuid.UUID
    conversation_id: uuid.UUID
    seq: int
    sender_id: uuid.UUID | None  # None for system messages and, for the account, for admin answers in support chats
    from_admin: bool = False  # written by "CampusHaat Admin"
    body: str  # "" when removed
    is_system: bool
    system_code: str | None = None  # translate in the UI; `body` is the English fallback
    system_params: dict[str, str] = Field(default_factory=dict)
    attachment_count: int = 0
    reply_to: QuoteOut | None = None
    client_msg_id: str | None = None
    created_at: datetime
    edited_at: datetime | None = None
    deleted: bool = False


class ParticipantOut(BaseModel):
    id: uuid.UUID
    name: str
    account_type: AccountType
    online: bool
    blocked_by_me: bool
    avatar_url: str | None = None
    last_seen_at: datetime | None = None  # only when both sides show "last seen" and they are offline


class ConversationOut(BaseModel):
    id: uuid.UUID
    kind: ConversationKind
    context_id: uuid.UUID | None
    last_message_at: datetime | None
    title: str | None = None  # the other participants' names ("CampusHaat Admin" in support chats)
    context_label: str | None = None  # listing / posting title or order number
    unread: int = 0
    last_message: MessageOut | None = None
    participants: list[ParticipantOut] = Field(default_factory=list)
    can_send: bool = True
    # message requests: "pending" + requested_by_me=False -> show accept / decline / block. A declined request looks
    # pending to the person who sent it.
    request_state: RequestState = RequestState.NONE
    requested_by_me: bool = False
    muted_until: datetime | None = None
    last_seq: int = 0
    my_read_seq: int = 0
    # ticks: the lowest seq every other member's devices received / read. read is None when receipts are hidden
    # (by the other side, or by me: it works both ways).
    others_delivered_seq: int = 0
    others_read_seq: int | None = None


class UnreadOut(BaseModel):
    messages: int
    conversations: int
    requests: int = 0


class BlockUserIn(BaseModel):
    user_id: uuid.UUID


class BlockedUserOut(BaseModel):
    user_id: uuid.UUID
    name: str


class ReceiptIn(BaseModel):
    seq: int = Field(ge=0)


class MuteIn(BaseModel):
    hours: int | None = Field(default=None, ge=1, le=24 * 365)  # None = unmute


class ChatSettingsIO(BaseModel):
    read_receipts: bool
    show_online: bool
    show_typing: bool = True
    show_last_seen: bool = True


class ChatSettingsIn(BaseModel):
    """Any of the switches; the ones left out stay as they are."""
    read_receipts: bool | None = None
    show_online: bool | None = None
    show_typing: bool | None = None
    show_last_seen: bool | None = None


class MessageReceiptOut(BaseModel):
    delivered_at: datetime | None
    read_at: datetime | None


class PersonOut(BaseModel):
    """People search: never email, phone, NID or address."""

    id: uuid.UUID
    name: str
    account_type: AccountType
    institution: str | None = None  # user accounts only


class WsTicketOut(BaseModel):
    ticket: str
    expires_in: int


class RealtimeDropIn(BaseModel):
    """A live connection the browser lost (POST /telemetry/realtime): reason codes only, nothing about the user."""
    model_config = ConfigDict(extra="forbid")
    code: int = Field(ge=1000, le=4999, strict=True)
    attempt: int = Field(ge=0, le=10_000, strict=True)
    connected_ms: int = Field(ge=0, le=7 * 24 * 3600 * 1000, strict=True)
    hidden: bool = Field(strict=True)


class RevisionOut(BaseModel):
    revision: int
    body: str


class ReportedMessageOut(MessageOut):
    sender_name: str | None = None
    revisions: list[RevisionOut] = Field(default_factory=list)  # the text before each edit


class SupportConversationOut(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    account_type: AccountType
    last_message_at: datetime | None
    waiting: bool  # the last message is the account's: an admin should answer


class SupportReportIn(BaseModel):
    """"Report to admin" (footer). The length floor and the link rules are checked in services/support_reports.py."""

    category: SupportReportCategory
    text: str = Field(max_length=1500)
    screenshot_url: str | None = Field(default=None, max_length=300)
    client_msg_id: str | None = Field(default=None, pattern=CLIENT_MSG_ID)


class SupportReportOut(BaseModel):
    id: uuid.UUID
    conversation_id: uuid.UUID
    category: SupportReportCategory
    status: SupportReportStatus
    created_at: datetime


class AdminName(BaseModel):
    """An admin, for the assignee picker."""

    id: uuid.UUID
    full_name: str


class SupportReportRow(BaseModel):
    """A line of the admin Inbox -> Reports queue. Never carries the report's text."""

    id: uuid.UUID
    conversation_id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    account_type: AccountType
    category: SupportReportCategory
    status: SupportReportStatus
    assignee_id: uuid.UUID | None
    assignee_name: str | None
    created_at: datetime
    updated_at: datetime
    resolved_at: datetime | None


class SupportBulkResolveIn(BaseModel):
    """Up to 100 reports to resolve at once; a repeated id counts once."""

    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)

    @field_validator("ids")
    @classmethod
    def _once_each(cls, v: list[uuid.UUID]) -> list[uuid.UUID]:
        return list(dict.fromkeys(v))


class SupportBulkResolveOut(BaseModel):
    resolved: list[uuid.UUID]
    already: list[uuid.UUID]
    missing: list[uuid.UUID]


class SupportNoteIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)

    @field_validator("body")
    @classmethod
    def _words(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("empty")
        return v.strip()


class SupportNoteOut(BaseModel):
    """An internal note: only admins ever receive this."""

    id: uuid.UUID
    author_id: uuid.UUID
    author_name: str
    body: str
    created_at: datetime


class SupportReportPatch(BaseModel):
    """Send only what changes. `assignee_id: null` clears the assignee."""

    status: SupportReportStatus | None = None
    assignee_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _something_changes(self):
        if not self.model_fields_set & {"status", "assignee_id"} or ("status" in self.model_fields_set and self.status is None):
            raise ValueError("nothing to change")
        return self


class SupportReportCounts(BaseModel):
    open: int
    in_progress: int
    resolved: int


# ------------------------------------------------------------ notifications
class PreferencesIn(BaseModel):
    preferences: dict[NotifyEvent, dict[DeliveryChannel, bool]]


class NotificationTargetOut(BaseModel):
    kind: str
    id: uuid.UUID | None
    route: str  # a path of this app, built by the server from the target registry


class NotificationOut(BaseModel):
    id: uuid.UUID
    type: str
    title_key: str  # i18n key; params are `payload`
    body_key: str | None
    payload: dict[str, str]
    target: NotificationTargetOut
    read: bool
    read_at: datetime | None
    created_at: datetime


class NotificationCountOut(BaseModel):
    count: int


class NotificationOpenOut(BaseModel):
    route: str | None  # None: gone, or the reader may no longer see it


class PreferencesOut(BaseModel):
    preferences: dict[NotifyEvent, dict[DeliveryChannel, bool]]


class PushConfigOut(BaseModel):
    enabled: bool
    public_key: str | None


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=10, max_length=200)
    auth: str = Field(min_length=10, max_length=100)


class PushSubscriptionIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1000)
    keys: PushKeys


class PushUnsubscribeIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1000)


class PublicUserOut(BaseModel):
    id: uuid.UUID
    display_name: str
    institution_id: uuid.UUID | None
    profession: str | None
    rating_as_seller: float
    rating_as_buyer: float
    rating_count: int
    member_since: datetime


class DeliveryRuleOut(ORM):
    version: int
    title_en: str
    title_bn: str
    body_en: str
    body_bn: str


class ReviewIn(BaseModel):
    context: ReviewContext
    context_id: uuid.UUID
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=1000)


class ReviewOut(ORM):
    id: uuid.UUID
    reviewer_id: uuid.UUID
    reviewee_id: uuid.UUID
    context: ReviewContext
    rating: int
    comment: str | None
    reviewee_role: str
    created_at: datetime


class MyReviewOut(ReviewOut):
    """A review of mine (written or received), with what it was about (an order number or a job's title)."""

    context_id: uuid.UUID
    other_name: str  # the other person: who was reviewed, or (received) who wrote it
    about: str


class ReportIn(BaseModel):
    target_type: ReportTarget
    target_id: uuid.UUID
    reason: str = Field(min_length=3, max_length=60)
    details: str | None = Field(default=None, max_length=2000)
    # target_type=message: every message the reporter chose, all from one conversation they can see (default: target_id).
    # An admin can then decrypt exactly these.
    message_ids: list[uuid.UUID] | None = Field(default=None, min_length=1, max_length=20)


class ReportOut(ORM):
    id: uuid.UUID
    reporter_id: uuid.UUID
    target_type: ReportTarget
    target_id: uuid.UUID
    reason: str
    details: str | None
    status: str
    admin_note: str | None
    action_taken: str | None
    created_at: datetime


class ReportResolveIn(BaseModel):
    status: str = Field(pattern="^(investigating|resolved|dismissed)$")
    admin_note: str | None = None
    action_taken: str | None = None


class DeliveryRuleIn(BaseModel):
    title_en: str = Field(min_length=3, max_length=200)
    title_bn: str = Field(min_length=3, max_length=200)
    body_en: str = Field(min_length=10)
    body_bn: str = Field(min_length=10)


class AdminOrderDetailOut(BaseModel):
    """GET /admin/orders/{id}: one order's whole money story."""
    order: OrderOut
    payments: list[AdminPaymentOut]
    refunds: list[RefundOut]
    held: Decimal  # paid in for this order, not yet released or refunded
