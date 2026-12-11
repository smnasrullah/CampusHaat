import asyncio
import logging
import os
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routers import admin, auth, chat, contracts, dashboards, delivery, jobs, kyc, listings, media, notifications, orders, public, realtime as live, reference, saved, shop, social, webhooks
from app.core import background, db, diagnostics, events, kv, realtime, storage
from app.core.config import get_settings
from app.services import readiness

settings = get_settings()


class _NoQueryString(logging.Filter):
    """uvicorn's access log: the path only. Query strings carry search terms (an admin searches by phone number)."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str):
            record.args = (*args[:2], args[2].split("?", 1)[0], *args[3:])
        return True


logging.getLogger("uvicorn.access").addFilter(_NoQueryString())


log = logging.getLogger(__name__)


def run_startup_checks() -> None:
    """Refuse to start on a half-configured deployment (called by the lifespan; tests call it directly)."""
    if problems := settings.secret_problems():  # these would otherwise fail later, as a 500 in the middle of a sign-up
        raise RuntimeError(
            "Secrets are not usable: " + "; ".join(problems) + ". Generate new values with `make secrets` and paste them into .env "
            "(changing HMAC_KEY or ENCRYPTION_KEY makes data already stored unreadable)."
        )
    if settings.env == "production" and (problems := settings.production_problems()):
        raise RuntimeError("Not ready for production, set: " + "; ".join(problems))
    if problems := settings.payment_problems():  # a half-configured gateway must not start in any environment
        raise RuntimeError("Payment gateway misconfigured: " + "; ".join(problems))
    if problems := settings.push_problems():
        raise RuntimeError("Push misconfigured: " + "; ".join(problems))
    if problems := settings.verification_problems():
        raise RuntimeError("; ".join(problems))
    if problems := settings.storage_problems():
        raise RuntimeError("; ".join(problems))
    if problems := settings.backup_problems():
        raise RuntimeError("; ".join(problems))
    if settings.resolved_email_backend == "disabled":
        log.warning("email is disabled: security notifications are not emailed (set SMTP_HOST to enable)")
    for problem in settings.origin_problems():
        log.warning(problem)
    if not settings.database_url.startswith("sqlite"):
        workers = max(1, int(os.environ.get("WEB_CONCURRENCY", "1") or 1))  # uvicorn reads the same variable
        total, warning = db.pool_budget(settings, workers)
        if warning:
            log.warning(warning)
        else:
            log.info("database pool: up to %d connections from the API (%d worker(s), pooler=%s)", total, workers, db.pooler_mode(settings))
    if not settings.redis_url:
        log.warning("REDIS_URL is not set: live events reach only sockets on this worker; run ONE worker (WEB_CONCURRENCY=1)")


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_startup_checks()
    await storage.check_on_startup(settings)
    await readiness.check_on_startup()
    background.start()  # RUN_BACKGROUND_IN_API: scheduler and notifier in this process (core/background.py)
    yield
    await background.stop()
    await events.drain()
    await realtime.close()
    await kv.close()


app = FastAPI(
    title=f"{settings.app_name} API",
    description=(
        "Marketplace and freelance platform for university and medical-college students and teachers in Bangladesh. "
        "Every route has an explicit auth dependency; errors carry a stable `code`."
    ),
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/docs" if settings.env != "production" else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.env != "production" else None,
)

app.add_middleware(diagnostics.CatchErrorsMiddleware)  # added first = innermost
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Captcha-Token", "Idempotency-Key"],
    expose_headers=[diagnostics.HEADER],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("Cache-Control", "no-store")
    if settings.cookie_secure:
        resp.headers.setdefault("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
    return resp


app.add_middleware(diagnostics.RequestIdMiddleware)  # added last = outermost


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError):
    """Say what is wrong, field by field, without echoing what was sent (passwords, codes, NID numbers)."""
    return diagnostics.validation_error(exc)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):  # only for what fails outside CatchErrorsMiddleware
    return diagnostics.server_error(request.scope, exc)


@app.get("/health")
async def health():
    """Liveness: the process answers."""
    return {"status": "ok"}


@app.get("/health/db")
async def database_health():
    """One round trip to the database. Like /health/realtime, not for the platform's health check (that is /health).
    Never the error's message: it can name the host and the user."""
    start = time.perf_counter()
    try:
        await asyncio.wait_for(db.ping(), readiness.TIMEOUT)
    except Exception as exc:
        log.warning("health/db: %s", db.error_name(exc))
        return JSONResponse(status_code=503, content={"ok": False, "error": db.error_name(exc)})
    return {"ok": True, "ms": round((time.perf_counter() - start) * 1000)}


@app.get("/health/realtime")
async def realtime_health():
    """The live channel's fan-out: memory (one worker) or Redis, and whether Redis answers. No counts, no users.
    Not for the platform's health check (that is /health): a Redis outage only means clients poll."""
    broker = realtime.get_broker()
    ok = await broker.healthy()
    return JSONResponse(status_code=200 if ok else 503, content={"status": "ok" if ok else "degraded", "broker": broker.kind})


@app.get("/health/ready")
async def ready():
    """Readiness: the database answers, is migrated to this code's head and the reference data is seeded."""
    ok, checks = await readiness.check()
    return JSONResponse(status_code=200 if ok else 503, content={"status": "ready" if ok else "not_ready", "checks": checks})


for r in (auth.router, auth.me_router, reference.router, kyc.router, listings.router, media.router, orders.router, delivery.router, shop.router, jobs.router, contracts.router, social.router, chat.router, live.router, notifications.router, saved.router, public.router, dashboards.router, admin.router, webhooks.router):
    app.include_router(r, prefix=settings.api_prefix)
