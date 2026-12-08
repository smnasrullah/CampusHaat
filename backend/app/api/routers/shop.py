"""The shop console's endpoints (HTTP only; the rules live in services.shop). Everything is the caller's own shop:
no route takes a shop id."""
import uuid
from enum import IntEnum
from typing import Literal

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile
from fastapi.responses import JSONResponse

from app.core.deps import DB, IdempotencyKey, ShopAccount, ShopUser, audit
from app.core.ratelimit import check_limit
from app.schemas.api import CsvReportOut, ShopCategoryOut, ShopHistoryOut, ShopInsightsOut, ShopProfileIn, ShopProfileOut, ShopQueueOut, StockHistoryOut, StockLevelsOut
from app.services import idempotency as idem
from app.services.shop import catalogue_csv, insights, profile, queue, stock_pages

router = APIRouter(prefix="/shop", tags=["shop"])


def limit(scope: str, times: int = 30, seconds: int = 60):
    """Per shop account, not per address."""

    async def dep(shop: ShopAccount) -> None:
        await check_limit(f"shop_{scope}", shop.id.hex, times, seconds)

    return Depends(dep)


# reads are open to a shop the admin has stopped: it still has accepted orders to finish, and a reason to read
@router.get("/queue", response_model=ShopQueueOut, dependencies=[limit("queue", 120)])
async def open_orders(db: DB, shop: ShopAccount):
    return await queue.open_orders(db, shop)


@router.get("/history", response_model=ShopHistoryOut, dependencies=[limit("history", 60)])
async def history(db: DB, shop: ShopAccount, page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100)):
    return await queue.history(db, shop, page, page_size)


@router.get("/profile", response_model=ShopProfileOut, dependencies=[limit("profile", 60)])
async def my_profile(db: DB, shop: ShopAccount):
    return profile.out(await profile.mine(db, shop), shop)


@router.patch("/profile", response_model=ShopProfileOut, dependencies=[limit("profile_change", 20)])
async def change_profile(body: ShopProfileIn, db: DB, shop: ShopUser, request: Request):
    changed = await profile.update(db, shop, body)
    await audit(db, "shop.profile_update", shop, "user", shop.id, request, fields=",".join(changed))
    return profile.out(await profile.mine(db, shop), shop)


# ------------------------------------------------------------ inventory
@router.get("/stock", response_model=StockLevelsOut, dependencies=[limit("stock", 120)])
async def stock_levels(db: DB, shop: ShopUser, q: str | None = Query(default=None, max_length=100), low: bool = False,
                       page: int = Query(default=1, ge=1), page_size: int = Query(default=50, ge=1, le=100)):
    return await stock_pages.levels(db, shop, q=q, low=low, page=page, page_size=page_size)


@router.get("/stock/{listing_id}/history", response_model=StockHistoryOut, dependencies=[limit("stock_history", 120)])
async def stock_history(listing_id: uuid.UUID, db: DB, shop: ShopUser):
    return await stock_pages.history(db, shop, listing_id)


@router.get("/categories", response_model=list[ShopCategoryOut], dependencies=[limit("categories", 60)])
async def my_categories(db: DB, shop: ShopUser):
    return await stock_pages.categories(db, shop)


# ------------------------------------------------------------ CSV
def attachment(body: str, name: str) -> Response:
    return Response(body, media_type="text/csv; charset=utf-8", headers={"Cache-Control": "no-store", "Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/listings.csv", response_class=Response, dependencies=[limit("listings_csv", 10)])
async def export_listings(db: DB, shop: ShopUser, request: Request):
    body = await catalogue_csv.export(db, shop)
    await audit(db, "shop.catalogue_export", shop, "user", shop.id, request)
    return attachment(body, "campushaat-items.csv")


@router.post("/import/preview", response_model=CsvReportOut, dependencies=[limit("import_preview", 30, 3600)])
async def preview_import(db: DB, shop: ShopUser, file: UploadFile = File(...)):
    rows, _ = await catalogue_csv.read(file)
    return await catalogue_csv.run(db, shop, rows, apply=False)


@router.post("/import", response_model=CsvReportOut, dependencies=[limit("import", 5, 3600)])
async def import_listings(db: DB, shop: ShopUser, request: Request, file: UploadFile = File(...), idempotency_key: IdempotencyKey = None):
    rows, fingerprint = await catalogue_csv.read(file)
    rec = await idem.begin(db, shop.id, "shop-import", idempotency_key, {"file": fingerprint})
    if isinstance(rec, JSONResponse):
        return rec
    report = await catalogue_csv.run(db, shop, rows, apply=True)
    await audit(db, "shop.catalogue_import", shop, "user", shop.id, request, created=report.create, updated=report.update)
    return idem.finish(rec, report)


# ------------------------------------------------------------ insights
class Days(IntEnum):  # a query string coerces to an enum, not to a Literal of numbers
    WEEK = 7
    MONTH = 30
    QUARTER = 90
    YEAR = 365


@router.get("/insights", response_model=ShopInsightsOut, dependencies=[limit("insights", 60)])
async def my_insights(db: DB, shop: ShopUser, days: Days = Days.MONTH, by: Literal["day", "week"] = "day"):
    return await insights.summary(db, shop, days=days, by=by)


@router.get("/insights.csv", response_class=Response, dependencies=[limit("insights_csv", 20)])
async def export_insights(db: DB, shop: ShopUser, request: Request, report: Literal["sales", "items", "customers"], days: Days = Days.MONTH,
                          by: Literal["day", "week"] = "day"):
    body = insights.to_csv(await insights.summary(db, shop, days=days, by=by), report)
    await audit(db, "shop.insights_export", shop, "user", shop.id, request, report=report)
    return attachment(body, f"campushaat-{report}-{days.value}d.csv")
