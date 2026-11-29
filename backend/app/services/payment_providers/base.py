"""The contract every payment provider implements. Services in app/services/gateway_payments.py use only this.

Rules for implementations:
- Never log request or response bodies: they hold tokens, app secrets and the payer's wallet number.
  Log the provider's status/error code only.
- Return what the provider said; do not decide whether the order is paid. gateway_payments.confirm() compares
  amount, currency, invoice and provider ref against our own records before anything is marked paid.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Literal, Protocol

GatewayState = Literal["completed", "pending", "failed"]


class ProviderError(Exception):
    """The provider refused or could not be reached. `code` is a stable error code (errors.<code> in the UI);
    `transient` = may succeed on retry (timeout, 5xx), so the payment must stay pending, not failed."""

    def __init__(self, code: str, provider_code: str | None = None, transient: bool = False):
        super().__init__(code)
        self.code, self.provider_code, self.transient = code, provider_code, transient


@dataclass(frozen=True)
class Checkout:
    gateway_ref: str  # provider's payment id
    redirect_url: str | None  # where the buyer completes the payment (None for manual)


@dataclass(frozen=True)
class GatewayResult:
    gateway_ref: str
    state: GatewayState
    provider_status: str | None  # raw status word, e.g. "Completed" / "Initiated"
    trx_id: str | None = None
    amount: Decimal | None = None
    currency: str | None = None
    invoice: str | None = None  # our payment id, echoed back by the provider
    payer_account: str | None = None  # PII: encrypt before storing, never log
    customer_authorized: bool = False  # buyer finished the provider's OTP/PIN step but nobody executed yet


@dataclass(frozen=True)
class RefundResult:
    refund_trx_id: str
    state: GatewayState
    amount: Decimal


class PaymentProvider(Protocol):
    name: str

    async def create_payment(self, *, invoice: str, amount: Decimal, payer_reference: str, callback_url: str) -> Checkout:
        """Start a checkout for `amount` BDT. `invoice` is our payment id; the provider echoes it back."""

    async def execute(self, gateway_ref: str) -> GatewayResult:
        """Capture a checkout the buyer has authorized (bKash: Execute Payment). Must be safe to call once only."""

    async def query(self, gateway_ref: str) -> GatewayResult:
        """Read-only status (bKash: Query Payment). Used after timeouts, for webhooks, and by the safety-net poll."""

    async def refund(self, *, gateway_ref: str, trx_id: str, amount: Decimal, reason: str, sku: str) -> RefundResult:
        """Send `amount` back to the wallet that paid."""

    async def refund_status(self, *, gateway_ref: str, trx_id: str) -> list[RefundResult]:
        """Refunds already made against this payment (to recover from a refund call that timed out)."""
