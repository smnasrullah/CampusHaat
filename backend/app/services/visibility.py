"""One rule for "is this listing's seller allowed to sell": a shop's items count only while the admin's approval stands.
(The listing's own status is a separate question, asked where it is needed.)"""
from sqlalchemy import or_, select

from app.models import Listing, Shop
from app.models.enums import ApprovalStatus

SELLER_MAY_SELL = or_(Listing.shop_id.is_(None), Listing.shop_id.in_(select(Shop.id).where(Shop.approval_status == ApprovalStatus.APPROVED)))
