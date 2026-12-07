"""Shared by the routes a guest may call: the per-IP limit and the short public cache."""
from fastapi import Request, Response

from app.core.net import rate_key_ip
from app.core.ratelimit import check_limit

CACHE = "public, max-age=30"


async def limit(request: Request, scope: str, times: int, seconds: int = 60) -> None:
    await check_limit(scope, rate_key_ip(request), times, seconds)


def cache_briefly(response: Response) -> None:
    """For guest LIST answers only. A shared cache must not hand them to someone who sends a token."""
    response.headers["Cache-Control"] = CACHE
    response.headers.append("Vary", "Authorization")
