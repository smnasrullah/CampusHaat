"""Provider notifications. These routes have NO user: the caller proves itself with the provider's signature
(AWS SNS for bKash), checked in the service before anything in the body is read. Everything else follows from
the provider's API, not from the notification (services/gateway_payments.py)."""
import json
import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.core.deps import DB, audit
from app.services import gateway_payments as gateway
from app.services.payment_providers.sns import SnsError

router = APIRouter(prefix="/payments/webhooks", tags=["webhooks"])
log = logging.getLogger("campushaat.payments")
MAX_BODY = 64 * 1024


def _refuse(code: str, status: int) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": {"code": code, "message": code}})


@router.post("/bkash", include_in_schema=False)
async def bkash_ipn(request: Request, db: DB):
    """bKash Instant Payment Notification (AWS SNS HTTPS subscription). Auth = SNS signature + our topic ARN."""
    raw = await request.body()
    if len(raw) > MAX_BODY:
        return _refuse("payload_too_large", 413)
    try:
        msg = json.loads(raw)  # SNS posts JSON with Content-Type text/plain
        if not isinstance(msg, dict):
            raise ValueError
    except ValueError:
        return _refuse("invalid_payload", 400)
    try:
        outcome = await gateway.handle_bkash_ipn(db, msg)
    except SnsError as e:
        log.warning("bkash webhook refused: %s", e.reason)  # reason only: never the message
        await audit(db, "webhook.refused", None, "webhook", "bkash", request, reason=e.reason)
        return _refuse("invalid_signature", 403)  # returned, not raised: the audit row is kept
    return {"status": outcome}
