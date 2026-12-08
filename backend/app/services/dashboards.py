"""Console dashboards (Phase 19-4): read-only summaries for the four account types.

Money stays Decimal (two places). Series are short and filled with zeros, so a chart never has gaps. The rows read are
the caller's own (the admin summary is the platform's, aggregated: no names or contact details). Dates are UTC days.
"""
from __future__ import annotations

import statistics
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Contract,
    DeliveryProfile,
    DeliveryRule,
    KycSubmission,
    Listing,
    Order,
    OrderEvent,
    OrderItem,
    Payment,
    Payout,
    Posting,
    Proposal,
    Report,
    SupportReport,
    User,
)
from app.models.base import utcnow
from app.models.enums import (
    AccountType,
    ContractStatus,
    KycStatus,
    LedgerAccountKind as K,
    ListingStatus,
    OrderStatus as S,
    PayeeKind,
    PaymentStatus,
    PayoutStatus,
    PostStatus,
    ProposalStatus,
    ReportStatus,
    SupportReportStatus,
)
from app.schemas.dashboards import (
    ActiveJob,
    ActiveOrder,
    AdminDashboard,
    CourierDashboard,
    DayValue,
    Fees,
    KycQueue,
    LowStock,
    MonthMoney,
    RecentEvent,
    ShopDashboard,
    SignupDay,
    MyJob,
    SellingItem,
    TopListing,
    UserCounts,
    UserDashboard,
    WeekValue,
)
from app.services import courier_earnings, jobs as jobs_service
from app.services import ledger, listings as listings_service, money_rules as mr, stock
from app.services.order_state import TERMINAL
from app.services.shop import insights

DAYS, WEEKS, MONTHS = 30, 8, 6
Z = mr.ZERO


# ------------------------------------------------------------------ helpers
def _day(ts: datetime) -> date:
    return ts.astimezone(UTC).date()


def _last_days(n: int = DAYS) -> list[date]:
    today = utcnow().date()
    return [today - timedelta(days=n - 1 - i) for i in range(n)]


def _since(days: list[date]) -> datetime:
    return datetime.combine(days[0], datetime.min.time(), tzinfo=UTC)


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _month_key(ts: datetime) -> str:
    return ts.astimezone(UTC).strftime("%Y-%m")


def _last_months(n: int = MONTHS) -> list[str]:
    y, m = utcnow().year, utcnow().month
    keys = []
    for _ in range(n):
        keys.append(f"{y:04d}-{m:02d}")
        y, m = (y, m - 1) if m > 1 else (y - 1, 12)
    return keys[::-1]


def _day_series(sums: dict[date, Decimal], days: list[date]) -> list[DayValue]:
    return [DayValue(date=d, value=mr.q(sums.get(d, Z))) for d in days]


async def _count(db: AsyncSession, model, *where) -> int:
    return (await db.execute(select(func.count()).select_from(model).where(*where))).scalar_one()


def _terminal() -> list[S]:
    return list(TERMINAL)


# -------------------------------------------------------------------- user
async def user_summary(db: AsyncSession, user: User) -> UserDashboard:
    mine = or_(Order.buyer_id == user.id, Order.seller_id == user.id)
    live = Order.status.notin_(_terminal())
    active = (await db.execute(select(Order).where(mine, live).order_by(Order.created_at.desc()).limit(5))).scalars().all()
    counts = UserCounts(
        active_orders=await _count(db, Order, mine, live),
        listings_active=await _count(db, Listing, Listing.seller_id == user.id, Listing.status == ListingStatus.ACTIVE),
        posts_open=await _count(db, Posting, Posting.poster_id == user.id, Posting.status == PostStatus.OPEN),
        contracts_active=await _count(
            db, Contract, or_(Contract.client_id == user.id, Contract.freelancer_id == user.id), Contract.status.in_([ContractStatus.ACTIVE, ContractStatus.DISPUTED])
        ),
        to_accept=await _count(db, Order, Order.seller_id == user.id, Order.status == S.PLACED),
        to_pay=await _count(db, Order, Order.buyer_id == user.id, Order.status == S.AWAITING_FEE_PAYMENT),
        to_choose_courier=await _count(db, Order, Order.buyer_id == user.id, Order.status == S.AWAITING_COURIER_SELECTION),
        proposals_waiting=await _count(
            db, Proposal, Proposal.status == ProposalStatus.SUBMITTED,
            Proposal.posting_id.in_(select(Posting.id).where(Posting.poster_id == user.id, Posting.status == PostStatus.OPEN)),
        ),
        listings_attention=await _count(db, Listing, Listing.seller_id == user.id, listings_service.needs_attention()),
    )
    on_sale = select(Listing).where(Listing.seller_id == user.id, Listing.status == ListingStatus.ACTIVE).order_by(Listing.created_at.desc()).limit(4)
    selling = [SellingItem(id=x.id, title=x.title, price=x.price, quantity=x.quantity, views=x.view_count) for x in (await db.execute(on_sale)).scalars()]
    hiring = select(Posting.id, Posting.title).where(Posting.poster_id == user.id, Posting.status == PostStatus.OPEN).order_by(Posting.created_at.desc()).limit(4)
    posts = (await db.execute(hiring)).all()
    applied = await jobs_service.proposal_counts(db, [p.id for p in posts])
    jobs = [MyJob(id=p.id, title=p.title, proposals=applied.get(p.id, (0, 0))[0], new_proposals=applied.get(p.id, (0, 0))[1]) for p in posts]
    months = _last_months()
    start = datetime(int(months[0][:4]), int(months[0][5:]), 1, tzinfo=UTC)
    done = (
        await db.execute(
            select(Order.completed_at, Order.buyer_id, Order.items_total, Order.delivery_fee).where(mine, Order.status == S.COMPLETED, Order.completed_at >= start)
        )
    ).all()
    bought, sold = defaultdict(lambda: Z), defaultdict(lambda: Z)
    for at, buyer_id, items, fee in done:
        if buyer_id == user.id:
            bought[_month_key(at)] += items + fee
        else:
            sold[_month_key(at)] += items
    recent = (
        await db.execute(
            select(OrderEvent.order_id, Order.order_no, OrderEvent.to_status, OrderEvent.created_at)
            .join(Order, Order.id == OrderEvent.order_id)
            .where(mine)
            .order_by(OrderEvent.created_at.desc())
            .limit(10)
        )
    ).all()
    return UserDashboard(
        counts=counts,
        selling=selling,
        jobs=jobs,
        active_orders=[ActiveOrder(id=o.id, order_no=o.order_no, status=o.status.value, as_="buyer" if o.buyer_id == user.id else "seller", items_total=o.items_total, created_at=o.created_at) for o in active],
        money_by_month=[MonthMoney(month=m, bought=mr.q(bought[m]), sold=mr.q(sold[m])) for m in months],
        recent=[RecentEvent(order_id=oid, order_no=no, status=st, at=at) for oid, no, st, at in recent],
    )


# -------------------------------------------------------------------- shop
async def shop_summary(db: AsyncSession, shop: User) -> ShopDashboard:
    by_status = dict((await db.execute(select(Order.status, func.count()).where(Order.seller_id == shop.id, Order.status.notin_(_terminal())).group_by(Order.status))).all())
    low = (
        await db.execute(
            select(Listing.id, Listing.title, Listing.quantity)
            .where(Listing.seller_id == shop.id, stock.IS_LOW)
            .order_by(Listing.quantity, Listing.title)
            .limit(8)
        )
    ).all()
    days = insights.last_days(DAYS)  # Bangladesh days, as on the Insights page
    since = insights.midnight(days[0])
    done = (await db.execute(select(Order.completed_at, Order.items_total).where(Order.seller_id == shop.id, Order.status == S.COMPLETED, Order.completed_at >= since))).all()
    sums: dict[date, Decimal] = defaultdict(lambda: Z)
    for at, total in done:
        sums[insights.local_day(at)] += total
    top = (
        await db.execute(
            select(OrderItem.listing_id, OrderItem.title_snapshot, func.sum(OrderItem.quantity), func.sum(OrderItem.quantity * OrderItem.unit_price))
            .join(Order, Order.id == OrderItem.order_id)
            .where(Order.seller_id == shop.id, Order.status == S.COMPLETED, Order.completed_at >= since)
            .group_by(OrderItem.listing_id, OrderItem.title_snapshot)
            .order_by(func.sum(OrderItem.quantity).desc())
            .limit(5)
        )
    ).all()
    return ShopDashboard(
        orders_by_status={s.value: n for s, n in by_status.items()},
        low_stock_limit=stock.LOW_AT,
        low_stock=[LowStock(id=i, title=t, quantity=q) for i, t, q in low],
        low_stock_count=await _count(db, Listing, Listing.seller_id == shop.id, stock.IS_LOW),
        listings_active=await _count(db, Listing, Listing.seller_id == shop.id, Listing.status == ListingStatus.ACTIVE),
        sales_by_day=_day_series(sums, days),
        sales_30d=mr.q(sum(sums.values(), Z)),
        orders_30d=len(done),
        top_listings=[TopListing(id=i, title=t, units=int(u), revenue=mr.q(r)) for i, t, u, r in top],
    )


# ---------------------------------------------------------------- delivery
async def courier_summary(db: AsyncSession, courier: User) -> CourierDashboard:
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == courier.id))).scalar_one()
    latest_rules = (await db.execute(select(func.max(DeliveryRule.version)).where(DeliveryRule.is_active))).scalar_one() or 0
    kyc = (await db.execute(select(KycSubmission.status).where(KycSubmission.user_id == courier.id).order_by(KycSubmission.created_at.desc()).limit(1))).scalar_one_or_none()
    job = (
        await db.execute(
            select(Order).where(Order.courier_id == courier.id, Order.status.in_([S.COURIER_ASSIGNED, S.PICKED_UP_BY_COURIER, S.OUT_FOR_DELIVERY])).order_by(Order.created_at).limit(1)
        )
    ).scalar_one_or_none()
    days = _last_days(WEEKS * 7)
    weeks = sorted({_monday(d) for d in days})[-WEEKS:]
    per_week: dict[date, Decimal] = defaultdict(lambda: Z)
    for order, net in await courier_earnings.per_order(db, courier.id):  # net: the same figures as pending and paid
        per_week[_monday(_day(order.completed_at or order.created_at))] += net
    paid = (await db.execute(select(func.coalesce(func.sum(Payout.amount), 0)).where(Payout.payee_id == courier.id, Payout.payee_kind == PayeeKind.COURIER, Payout.status == PayoutStatus.PAID))).scalar_one()
    return CourierDashboard(
        available=dp.available,
        rating=dp.rating,
        rating_count=dp.rating_count,
        completed_count=dp.completed_count,
        rules_acknowledged=dp.rules_version_ack >= latest_rules,
        rules_current=latest_rules,
        steps={"identity": kyc.value if kyc else "none", "approval": dp.approval_status.value},
        active_job=ActiveJob(id=job.id, order_no=job.order_no, status=job.status.value) if job else None,
        earnings_by_week=[WeekValue(week=w, value=mr.q(per_week.get(w, Z))) for w in weeks],
        earned=mr.q(sum(per_week.values(), Z)),
        paid=mr.q(paid),
        pending=mr.q(await ledger.balance(db, K.COURIER_PAYABLE, courier.id)),
    )


# ------------------------------------------------------------------- admin
async def admin_summary(db: AsyncSession) -> AdminDashboard:
    days = _last_days()
    since = _since(days)
    signups = {d: {"user": 0, "delivery": 0, "shop": 0} for d in days}
    for at, kind in (await db.execute(select(User.created_at, User.account_type).where(User.created_at >= since))).all():
        if kind != AccountType.ADMIN and _day(at) in signups:
            signups[_day(at)][kind.value] += 1
    now = utcnow()
    waiting = [(now - at).total_seconds() / 3600 for (at,) in (await db.execute(select(KycSubmission.created_at).where(KycSubmission.status == KycStatus.SUBMITTED))).all()]
    by_status = dict((await db.execute(select(Order.status, func.count()).group_by(Order.status))).all())
    done = (await db.execute(select(Order.completed_at, Order.items_total).where(Order.status == S.COMPLETED, Order.completed_at.is_not(None)))).all()
    gmv: dict[date, Decimal] = defaultdict(lambda: Z)
    for at, total in done:
        gmv[_day(at)] += total
    collected = (await db.execute(select(func.coalesce(func.sum(Payment.fee_amount), 0)).where(Payment.status == PaymentStatus.VERIFIED))).scalar_one()
    paid = (await db.execute(select(func.coalesce(func.sum(Payout.amount), 0)).where(Payout.payee_kind == PayeeKind.COURIER, Payout.status == PayoutStatus.PAID))).scalar_one()
    return AdminDashboard(
        signups_by_day=[SignupDay(date=d, **signups[d]) for d in days],
        kyc_queue=KycQueue(count=len(waiting), oldest_hours=round(max(waiting), 1) if waiting else None, median_hours=round(statistics.median(waiting), 1) if waiting else None),
        orders_by_status={s.value: n for s, n in by_status.items()},
        gmv_by_day=_day_series(gmv, days),
        gmv_30d=mr.q(sum((v for d, v in gmv.items() if d >= days[0]), Z)),
        gmv_total=mr.q(sum(gmv.values(), Z)),
        fees=Fees(collected=mr.q(collected), paid_to_couriers=mr.q(paid)),
        reports_open=await _count(db, Report, Report.status == ReportStatus.OPEN),
        support_open=await _count(db, SupportReport, SupportReport.status.in_([SupportReportStatus.OPEN, SupportReportStatus.IN_PROGRESS])),
    )
