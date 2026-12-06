"""Console dashboards (Phase 19-4). HTTP only: the numbers are built in services/dashboards.py."""
from fastapi import APIRouter

from app.core.deps import DB, AdminUser, CourierUser, MemberUser, ShopUser
from app.schemas.dashboards import AdminDashboard, CourierDashboard, ShopDashboard, UserDashboard
from app.services import dashboards

router = APIRouter(tags=["dashboards"])


@router.get("/dashboard/user", response_model=UserDashboard)
async def user_dashboard(db: DB, user: MemberUser):
    return await dashboards.user_summary(db, user)


@router.get("/dashboard/shop", response_model=ShopDashboard)
async def shop_dashboard(db: DB, shop: ShopUser):
    return await dashboards.shop_summary(db, shop)


@router.get("/dashboard/delivery", response_model=CourierDashboard)
async def delivery_dashboard(db: DB, courier: CourierUser):
    return await dashboards.courier_summary(db, courier)


@router.get("/admin/dashboard", response_model=AdminDashboard)
async def admin_dashboard(db: DB, admin: AdminUser):
    return await dashboards.admin_summary(db)
