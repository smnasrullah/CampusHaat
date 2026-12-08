"""Console dashboards (Phase 19-4). Read-only summaries: counts, money (Decimal, two places) and short series.
Nothing personal: no names, contact details or NID data."""
import datetime as dt
import uuid
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field


class DayValue(BaseModel):
    date: dt.date
    value: Decimal


class WeekValue(BaseModel):
    week: dt.date  # the Monday
    value: Decimal


class MonthMoney(BaseModel):
    month: str  # YYYY-MM
    bought: Decimal
    sold: Decimal


# ------------------------------------------------------------------ user
class UserCounts(BaseModel):
    active_orders: int
    listings_active: int
    posts_open: int
    contracts_active: int
    to_accept: int  # my sales waiting for my answer
    to_pay: int  # my purchases waiting for the courier fee
    to_choose_courier: int  # my purchases with offers to compare
    proposals_waiting: int  # applications on my open posts that I have not answered
    listings_attention: int  # my listings taken down, sold out or without a photo


class SellingItem(BaseModel):
    id: uuid.UUID
    title: str
    price: Decimal
    quantity: int
    views: int


class MyJob(BaseModel):
    id: uuid.UUID
    title: str
    proposals: int
    new_proposals: int


class ActiveOrder(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: uuid.UUID
    order_no: str
    status: str
    as_: str = Field(alias="as")  # buyer | seller
    items_total: Decimal
    created_at: dt.datetime


class RecentEvent(BaseModel):
    order_id: uuid.UUID
    order_no: str
    status: str
    at: dt.datetime


class UserDashboard(BaseModel):
    counts: UserCounts
    active_orders: list[ActiveOrder]
    selling: list[SellingItem]  # newest items on sale
    jobs: list[MyJob]  # my posts still hiring, newest first
    money_by_month: list[MonthMoney]
    recent: list[RecentEvent]


# ------------------------------------------------------------------ shop
class LowStock(BaseModel):
    id: uuid.UUID
    title: str
    quantity: int


class TopListing(BaseModel):
    id: uuid.UUID
    title: str
    units: int
    revenue: Decimal


class ShopDashboard(BaseModel):
    orders_by_status: dict[str, int]  # orders still in progress
    low_stock_limit: int
    low_stock: list[LowStock]  # the first few
    low_stock_count: int
    listings_active: int
    sales_by_day: list[DayValue]
    sales_30d: Decimal
    orders_30d: int
    top_listings: list[TopListing]


# -------------------------------------------------------------- delivery
class ActiveJob(BaseModel):
    id: uuid.UUID
    order_no: str
    status: str


class CourierDashboard(BaseModel):
    available: bool
    rating: float
    rating_count: int
    completed_count: int
    rules_acknowledged: bool
    rules_current: int
    steps: dict[str, str]  # identity (the ID check) and approval -> the decision
    active_job: ActiveJob | None
    earnings_by_week: list[WeekValue]
    earned: Decimal  # all fees earned from finished deliveries
    paid: Decimal  # paid out by the admin
    pending: Decimal  # earned, not yet paid out


# ----------------------------------------------------------------- admin
class SignupDay(BaseModel):
    date: dt.date
    user: int
    delivery: int
    shop: int


class KycQueue(BaseModel):
    count: int
    oldest_hours: float | None
    median_hours: float | None


class Fees(BaseModel):
    collected: Decimal  # delivery fees from verified payments
    paid_to_couriers: Decimal


class AdminDashboard(BaseModel):
    signups_by_day: list[SignupDay]
    kyc_queue: KycQueue
    orders_by_status: dict[str, int]
    gmv_by_day: list[DayValue]
    gmv_30d: Decimal
    gmv_total: Decimal
    fees: Fees
    reports_open: int
    support_open: int
