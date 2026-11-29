"""Payment providers behind one interface (base.PaymentProvider). PAYMENT_MODE_<METHOD> picks manual or api per method."""
from __future__ import annotations

from app.core.config import get_settings
from app.core.errors import bad_request
from app.models.enums import PaymentChannel, PaymentMethod
from app.services.payment_providers.base import Checkout, GatewayResult, PaymentProvider, ProviderError, RefundResult
from app.services.payment_providers.bkash import BkashProvider
from app.services.payment_providers.manual import ManualProvider
from app.services.payment_providers.nagad import NagadProvider

__all__ = ["Checkout", "GatewayResult", "PaymentProvider", "ProviderError", "RefundResult", "channel_for", "provider_for"]

WALLETS = (PaymentMethod.BKASH, PaymentMethod.NAGAD)
_API = {PaymentMethod.BKASH: BkashProvider, PaymentMethod.NAGAD: NagadProvider}


def channel_for(method: PaymentMethod) -> PaymentChannel:
    s = get_settings()
    mode = {PaymentMethod.BKASH: s.payment_mode_bkash, PaymentMethod.NAGAD: s.payment_mode_nagad}.get(method, "manual")
    return PaymentChannel(mode)


def provider_for(method: PaymentMethod, channel: PaymentChannel | None = None) -> PaymentProvider:
    """The provider for a method. `channel` given = the channel the payment was MADE through (a payment made by API
    is still queried and refunded by API after the mode was switched back to manual)."""
    if method not in WALLETS:
        raise bad_request("invalid_payment_method")
    if (channel or channel_for(method)) == PaymentChannel.MANUAL:
        return ManualProvider()
    return _API[method]()
