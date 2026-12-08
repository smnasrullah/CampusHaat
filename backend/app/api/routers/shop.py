"""The shop console's endpoints (HTTP only; the rules live in services.shop). Everything is the caller's own shop:
no route takes a shop id."""
from fastapi import APIRouter, Depends, Query, Request

from app.core.deps import DB, ShopAccount, ShopUser, audit
from app.core.ratelimit import check_limit
from app.schemas.api import ShopHistoryOut, ShopProfileIn, ShopProfileOut, ShopQueueOut
from app.services.shop import profile, queue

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
    return profile.out(await profile.mine(db, shop))


@router.patch("/profile", response_model=ShopProfileOut, dependencies=[limit("profile_change", 20)])
async def change_profile(body: ShopProfileIn, db: DB, shop: ShopUser, request: Request):
    changed = await profile.update(db, shop, body)
    await audit(db, "shop.profile_update", shop, "user", shop.id, request, fields=",".join(changed))
    return profile.out(await profile.mine(db, shop))
