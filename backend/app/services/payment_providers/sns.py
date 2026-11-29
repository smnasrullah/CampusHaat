"""Verify an AWS SNS HTTP(S) message (bKash Instant Payment Notification is delivered through SNS).

Checks, all of which must pass before anything in the message is believed:
1. SigningCertURL is https on sns.<region>.amazonaws.com (or .com.cn) and ends in .pem: an attacker cannot point
   us at their own certificate.
2. The RSA signature (SignatureVersion 1 = SHA1, 2 = SHA256, PKCS#1 v1.5) over AWS's canonical string is valid.
3. TopicArn is exactly the topic configured for our merchant account (BKASH_IPN_TOPIC_ARN).
4. Timestamp is recent (WEBHOOK_MAX_AGE_MINUTES); replays inside the window are stopped by webhook_events.

Message must be the JSON *string* SNS signs. A pre-parsed object cannot be re-serialised byte-for-byte, so it is
refused rather than "verified" against a guess.
"""
from __future__ import annotations

import base64
import binascii
import re
from datetime import datetime, timedelta
from urllib.parse import urlparse

import httpx
from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from app.models.base import utcnow

CERT_TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests serve their own certificate
_CERT_HOST = re.compile(r"^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$")
_cert_cache: dict[str, rsa.RSAPublicKey] = {}

_FIELDS = {
    "Notification": ("Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"),
    "SubscriptionConfirmation": ("Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"),
    "UnsubscribeConfirmation": ("Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"),
}


class SnsError(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason  # safe to log: never contains message content


def is_aws_sns_url(url: str) -> bool:
    try:
        u = urlparse(url)
        port = u.port  # raises ValueError for a port that is not a number
    except ValueError:
        return False
    return u.scheme == "https" and bool(_CERT_HOST.match(u.hostname or "")) and port in (None, 443)


def canonical(msg: dict) -> bytes:
    kind = msg.get("Type")
    fields = _FIELDS.get(kind) if isinstance(kind, str) else None
    if fields is None:
        raise SnsError("unknown_type")
    out = []
    for k in fields:
        if k == "Subject" and msg.get(k) is None:
            continue  # optional, and only part of the string when present
        v = msg.get(k)
        if not isinstance(v, str):
            raise SnsError(f"missing_{k}")
        out.append(f"{k}\n{v}\n")
    return "".join(out).encode()


async def _public_key(url: str) -> rsa.RSAPublicKey:
    if url in _cert_cache:
        return _cert_cache[url]
    try:
        async with httpx.AsyncClient(timeout=10, transport=CERT_TRANSPORT, follow_redirects=False) as c:
            r = await c.get(url)
        r.raise_for_status()
        key = x509.load_pem_x509_certificate(r.content).public_key()
    except (httpx.HTTPError, ValueError) as e:
        raise SnsError("cert_unavailable") from e
    if not isinstance(key, rsa.RSAPublicKey):
        raise SnsError("cert_not_rsa")
    if len(_cert_cache) > 32:
        _cert_cache.clear()
    _cert_cache[url] = key
    return key


async def verify(msg: dict, topic_arn: str, max_age_minutes: int) -> None:
    """Raise SnsError unless the message is authentic, from our topic, and fresh."""
    if not topic_arn:
        raise SnsError("not_configured")
    url = msg.get("SigningCertURL")
    if not isinstance(url, str) or not is_aws_sns_url(url) or not urlparse(url).path.endswith(".pem"):
        raise SnsError("bad_cert_url")
    algo = {"1": hashes.SHA1(), "2": hashes.SHA256()}.get(str(msg.get("SignatureVersion")))  # noqa: S303 - SNS v1 is SHA1 by spec
    if algo is None:
        raise SnsError("bad_signature_version")
    try:
        sig = base64.b64decode(msg.get("Signature") or "", validate=True)
    except (binascii.Error, ValueError) as e:
        raise SnsError("bad_signature") from e
    data = canonical(msg)
    key = await _public_key(url)
    try:
        key.verify(sig, data, padding.PKCS1v15(), algo)
    except InvalidSignature as e:
        raise SnsError("bad_signature") from e
    if msg.get("TopicArn") != topic_arn:
        raise SnsError("wrong_topic")
    try:
        ts = datetime.fromisoformat(str(msg.get("Timestamp")).replace("Z", "+00:00"))
    except ValueError as e:
        raise SnsError("bad_timestamp") from e
    if ts.tzinfo is None or abs(utcnow() - ts) > timedelta(minutes=max_age_minutes):
        raise SnsError("stale")
