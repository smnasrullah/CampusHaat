"""Requests that act on the httpOnly refresh cookie come from this site's own pages only.

SameSite=Strict already keeps other sites' forms from sending the cookie; this also refuses a page on another origin of
the same site (another subdomain) or a browser that ignores SameSite. Browsers send Origin on every POST; a request
without one is not a browser form, and has no cookie unless its sender already holds it.
"""
from urllib.parse import urlsplit

from fastapi import Request

from app.core.config import get_settings
from app.core.errors import forbidden


def _origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}".lower()


async def same_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    # Sec-Fetch-Site is set by the browser and cannot be set by a page; "same-site" (a sibling subdomain) is not enough
    if origin is None or request.headers.get("sec-fetch-site") == "same-origin":
        return
    s = get_settings()
    allowed = {_origin(o) for o in (*s.cors_origins, s.frontend_base_url)}
    # behind the proxy the page and the API share a host
    if origin.lower() not in allowed and urlsplit(origin).netloc.lower() != request.headers.get("host", "").lower():
        raise forbidden("cross_site_request")
