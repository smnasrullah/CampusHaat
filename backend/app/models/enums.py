import enum


class S(str, enum.Enum):
    """str-enum base: values are what is stored in DB / sent over the API."""

    def __str__(self) -> str:  # pragma: no cover
        return self.value


class AccountType(S):
    """One users row = one account of exactly one type. The same Gmail/phone may hold one account of each type."""

    USER = "user"  # student / teacher: buyer + seller + job poster + job taker in ONE account; no NID
    DELIVERY = "delivery"  # courier: NID + admin approval + rules acknowledgement before bidding
    SHOP = "shop"  # sells in bulk, prepares pickup orders: NID + admin approval
    ADMIN = "admin"  # created by an admin only

    @property
    def needs_nid(self) -> bool:
        return self in (AccountType.DELIVERY, AccountType.SHOP)


class ApprovalStatus(S):
    """Admin decision on a delivery or shop account (kept on delivery_profiles / shops), after its NID was approved."""

    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUSPENDED = "suspended"


class AccountStatus(S):
    PENDING_VERIFY = "pending_verify"  # has not yet proven identity with any one method
    PENDING_KYC = "pending_kyc"  # can browse/chat, cannot trade until admin verifies NID
    ACTIVE = "active"
    SUSPENDED = "suspended"
    BLOCKED = "blocked"
    CLOSED = "closed"  # NID rejected / grace period expired
    DEACTIVATED = "deactivated"  # the owner's own choice; the next sign-in brings it back (services/account_self.py)


class EmailClaimStatus(S):
    PENDING_ADMIN = "pending_admin"  # someone says "this address is mine": waiting for an admin
    APPROVED = "approved"
    REJECTED = "rejected"


class RecoveryStatus(S):
    STARTED = "started"  # recovery token handed out (or emailed), waiting for the user
    PENDING_ADMIN = "pending_admin"  # all factors passed, waiting for an admin
    APPROVED = "approved"  # admin approved; usable after the cool-off
    COMPLETED = "completed"  # new authenticator confirmed
    REJECTED = "rejected"  # by admin
    FAILED = "failed"  # a factor was wrong (one try per request)
    CANCELLED = "cancelled"  # by the account owner from the email
    EXPIRED = "expired"


class Profession(S):
    STUDENT = "student"
    TEACHER = "teacher"


class InstitutionKind(S):
    PUBLIC_UNIVERSITY = "public_university"
    PRIVATE_UNIVERSITY = "private_university"
    INTERNATIONAL_UNIVERSITY = "international_university"
    SPECIAL_UNIVERSITY = "special_university"
    MEDICAL_COLLEGE = "medical_college"
    DENTAL_COLLEGE = "dental_college"
    OTHER = "other"


class KycStatus(S):
    SUBMITTED = "submitted"
    APPROVED = "approved"
    REJECTED = "rejected"


class ListingKind(S):
    BOOK = "book"
    INSTRUMENT = "instrument"


class Condition(S):
    NEW = "new"
    LIKE_NEW = "like_new"
    GOOD = "good"
    FAIR = "fair"


class ListingStatus(S):
    DRAFT = "draft"
    ACTIVE = "active"
    SOLD = "sold"
    ARCHIVED = "archived"  # deleted by the seller
    REMOVED = "removed"  # by admin
    PAUSED = "paused"  # hidden by the seller for now


class Fulfillment(S):
    DELIVERY = "delivery"
    PICKUP = "pickup"  # buyer collects from shop / other user


class OrderStatus(S):
    PLACED = "placed"
    SELLER_ACCEPTED = "seller_accepted"
    SELLER_REJECTED = "seller_rejected"
    CANCELLED = "cancelled"
    # pickup branch
    READY_FOR_PICKUP = "ready_for_pickup"
    # delivery branch
    AWAITING_COURIER_SELECTION = "awaiting_courier_selection"
    AWAITING_FEE_PAYMENT = "awaiting_fee_payment"
    FEE_VERIFYING = "fee_verifying"
    COURIER_ASSIGNED = "courier_assigned"
    PICKED_UP_BY_COURIER = "picked_up_by_courier"
    OUT_FOR_DELIVERY = "out_for_delivery"
    DELIVERED = "delivered"
    COMPLETED = "completed"
    DISPUTED = "disputed"
    REFUNDED = "refunded"


class PaymentMethod(S):
    BKASH = "bkash"
    NAGAD = "nagad"
    COD = "cod"
    CASH_AT_PICKUP = "cash_at_pickup"
    ESCROW = "escrow"  # item price: buyer pays the platform (with the delivery fee); platform pays the seller after release


class PaymentPurpose(S):
    ITEM = "item"
    DELIVERY_FEE = "delivery_fee"
    ORDER = "order"  # escrow order: item price + delivery fee in one transfer
    MILESTONE = "milestone"


class PaymentStatus(S):
    INITIATED = "initiated"  # api: checkout created at the provider, buyer has not finished it yet
    SUBMITTED = "submitted"  # manual: buyer typed a TrxID, waiting for an admin
    VERIFIED = "verified"
    REJECTED = "rejected"  # manual: admin refused the TrxID
    FAILED = "failed"  # api: cancelled / failed / given up; never executed, so the buyer was not charged


class PaymentChannel(S):
    MANUAL = "manual"  # TrxID typed by the buyer, verified by an admin
    API = "api"  # provider checkout, confirmed by the provider's API


class OfferStatus(S):
    OFFERED = "offered"
    SELECTED = "selected"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"
    EXPIRED = "expired"


class PayoutStatus(S):
    PENDING = "pending"
    PAID = "paid"
    FAILED = "failed"


class PayeeKind(S):
    COURIER = "courier"
    SELLER = "seller"


class LedgerAccountKind(S):
    """Chart of accounts. Asset accounts are debit-normal; everything else is credit-normal."""

    PLATFORM_ESCROW = "platform_escrow"  # asset: money physically in the platform's bKash/Nagad wallets
    BUYER_FUNDS = "buyer_funds"  # liability, per buyer: paid in, held for an order, not yet released
    COURIER_PAYABLE = "courier_payable"  # liability, per courier: earned, not yet paid out
    SELLER_PAYABLE = "seller_payable"  # liability, per seller (negative = seller owes the platform)
    REFUNDS = "refunds"  # liability, per buyer: refund approved, not yet sent back
    PLATFORM_REVENUE = "platform_revenue"  # income: commission
    PLATFORM_EXPENSE = "platform_expense"  # expense: refund costs the platform chose to bear


class LedgerTxnKind(S):
    PAYMENT = "payment"
    RELEASE = "release"
    REFUND_APPROVED = "refund_approved"
    REFUND_PAID = "refund_paid"
    PAYOUT = "payout"
    PAYOUT_REVERSED = "payout_reversed"  # the payout never arrived: the payable is owed again


class FeeBearer(S):
    """Who loses the delivery fee when a paid order is refunded."""

    BUYER = "buyer"  # fee not refunded; courier is paid
    COURIER = "courier"  # fee refunded; courier gets nothing (always the case before pickup)
    SELLER = "seller"  # fee refunded; courier is paid; seller's balance is charged
    PLATFORM = "platform"  # fee refunded; courier is paid; platform expense


class RefundStatus(S):
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"  # ledger settled; money owed to the buyer
    PAID = "paid"  # admin sent it back (or nothing was owed)
    REJECTED = "rejected"


class PostType(S):
    JOB = "job"  # longer engagement / hiring
    TASK = "task"  # small piece of work ("kaj")
    PROJECT = "project"  # project that needs a team / collaborators


class Visibility(S):
    PUBLIC = "public"
    UNIVERSITY = "university"  # only members of the poster's institution
    PRIVATE = "private"  # invited users only


class PostStatus(S):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    CLOSED = "closed"


class BudgetType(S):
    FIXED = "fixed"
    HOURLY = "hourly"


class ProposalStatus(S):
    SUBMITTED = "submitted"
    SHORTLISTED = "shortlisted"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"


class ContractStatus(S):
    ACTIVE = "active"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    DISPUTED = "disputed"


class MilestoneStatus(S):
    """Allowed moves and who may make them: services/contract_state.py."""

    PROPOSED = "proposed"  # one side suggested it, the other has not agreed yet
    PENDING = "pending"  # agreed: the freelancer is working on it
    SUBMITTED = "submitted"  # work handed in, the client is reviewing
    REVISION_REQUESTED = "revision_requested"
    APPROVED = "approved"  # accepted by the client, payment due
    PAID = "paid"  # the client recorded a payment made outside the platform
    CANCELLED = "cancelled"


class MilestonePayMethod(S):
    """How the client says they paid a milestone. A record only: the platform never holds this money."""

    BKASH = "bkash"
    NAGAD = "nagad"
    BANK = "bank"
    CASH = "cash"


class ConversationKind(S):
    DIRECT = "direct"
    LISTING = "listing"
    ORDER = "order"
    POSTING = "posting"
    CONTRACT = "contract"
    SUPPORT = "support"  # an account <-> the admin team (one per account)


class RequestState(S):
    """Message requests: a `direct` chat between strangers starts PENDING (services/chat.py)."""

    NONE = "none"  # no request needed (order, contract, listing, posting, support, admin, people who know each other)
    PENDING = "pending"
    ACCEPTED = "accepted"
    DECLINED = "declined"


class ReviewContext(S):
    ORDER = "order"  # buyer <-> seller
    DELIVERY = "delivery"  # buyer -> courier
    CONTRACT = "contract"  # client <-> freelancer


class ReportTarget(S):
    USER = "user"
    LISTING = "listing"
    ORDER = "order"
    POSTING = "posting"
    MESSAGE = "message"
    DELIVERY = "delivery"
    SHOP = "shop"


class ReportStatus(S):
    OPEN = "open"
    INVESTIGATING = "investigating"
    RESOLVED = "resolved"
    DISMISSED = "dismissed"


class SupportReportCategory(S):
    """What a "Report to admin" is about (the chips in the footer dialog)."""

    BUG = "bug"
    PAYMENT = "payment"
    DELIVERY = "delivery"
    ACCOUNT = "account"
    ABUSE = "abuse"
    OTHER = "other"


class SupportReportStatus(S):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    RESOLVED = "resolved"


class NotifyEvent(S):
    """What a user can switch email / browser push on or off for. In-app notifications are always kept."""

    OFFER_NEW = "offer_new"  # a courier sent a delivery offer
    OFFER_SELECTED = "offer_selected"  # the buyer chose this courier
    FEE_VERIFIED = "fee_verified"
    DELIVERED = "delivered"
    MESSAGE = "message"  # digest of unread chat messages
    KYC = "kyc"  # NID approved / rejected
    INVITE = "invite"  # a poster invited the user to a job post
    NEW_REQUEST = "new_request"  # a delivery request in a courier's area (push only)


class DeliveryChannel(S):
    EMAIL = "email"
    PUSH = "push"


class DeliveryStatus(S):
    PENDING = "pending"
    SENT = "sent"
    SKIPPED = "skipped"  # switched off, no device, daily cap, account blocked
    FAILED = "failed"  # gave up after the retries


class VehicleType(S):
    WALK = "walk"
    BICYCLE = "bicycle"
    MOTORBIKE = "motorbike"
    VAN = "van"
