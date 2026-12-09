"""Client IP, safe behind a reverse proxy.

X-Forwarded-For is honoured only when the direct peer is in TRUSTED_PROXIES; then the right-most address that is
not itself a trusted proxy is the client. A client talking to the API directly cannot spoof its IP this way.
IPv6 clients are grouped per /64 for rate limiting (one subscriber usually owns a whole /64).
"""
import ipaddress
from functools import lru_cache

from fastapi import Request

from app.core.config import get_settings


@lru_cache(maxsize=8)
def _trusted(cidrs: tuple[str, ...]) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    return tuple(ipaddress.ip_network(c, strict=False) for c in cidrs)


def _is_trusted(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in net for net in _trusted(tuple(get_settings().trusted_proxies)))


def ip_in(ip: str, cidrs: list[str]) -> bool:
    """`ip` is inside one of `cidrs`. An IPv4 client seen as ::ffff:a.b.c.d counts as a.b.c.d; garbage is outside."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if addr.version == 6 and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return any(addr in net for net in _trusted(tuple(cidrs)))


def client_ip(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    if not _is_trusted(peer):
        return peer
    chain = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    for hop in reversed(chain):
        if not _is_trusted(hop):
            try:
                return str(ipaddress.ip_address(hop))
            except ValueError:
                return peer  # garbage from the client: fall back to the proxy address
    return peer


def rate_key_ip(request: Request) -> str:
    ip = client_ip(request)
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if addr.version == 6:
        return str(ipaddress.ip_network(f"{addr}/64", strict=False))
    return ip
