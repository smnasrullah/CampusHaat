"""Client IP, safe behind reverse proxies. In order:

1. EDGE_SECRET: the web host that forwards /api (Vercel) sends the shared secret; only then is its client-address
   header (x-vercel-forwarded-for) believed. Without the secret anyone could send that header.
2. CLIENT_IP_HEADER: a header the platform's edge overwrites on every request (cf-connecting-ip on Render, which sits
   behind Cloudflare). This is what the live socket and direct calls to the API host get.
3. X-Forwarded-For, only when the direct peer is in TRUSTED_PROXIES; then the right-most address that is not itself a
   trusted proxy is the client. A client talking to the API directly cannot spoof its IP this way.
4. The peer.
Rate limits and audit logs use this address; with none of 1-3 configured behind a proxy, everyone shares the proxy's.
IPv6 clients are grouped per /64 for rate limiting (one subscriber usually owns a whole /64).
"""
import hmac
import ipaddress
from functools import lru_cache

from starlette.requests import HTTPConnection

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


def _ip(value: str | None) -> str | None:
    try:
        return str(ipaddress.ip_address(value.strip())) if value else None
    except ValueError:
        return None


def _from_edge(request: HTTPConnection) -> str | None:
    """1. The web host that forwards /api (Vercel) proved itself with the shared secret: its client header is the
    visitor. Vercel overwrites that header; if a list ever arrives, the entry it wrote is the last one."""
    s = get_settings()
    if not s.edge_secret:
        return None
    sent = request.headers.get(s.edge_secret_header, "")
    if not hmac.compare_digest(sent.encode(), s.edge_secret.encode()):
        return None
    chain = request.headers.get(s.edge_client_ip_header, "").split(",")
    return _ip(chain[-1])


def client_ip(request: HTTPConnection) -> str:
    """The visitor's address: the verified web host's header, else the platform edge's header, else X-Forwarded-For
    from TRUSTED_PROXIES, else the peer. A value that is not an IP address is skipped."""
    if found := _from_edge(request):
        return found
    if (header := get_settings().client_ip_header) and (found := _ip(request.headers.get(header))):
        return found  # 2. overwritten by the platform's edge (Cloudflare in front of Render)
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


def rate_key_ip(request: HTTPConnection) -> str:
    ip = client_ip(request)
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if addr.version == 6:
        return str(ipaddress.ip_network(f"{addr}/64", strict=False))
    return ip
