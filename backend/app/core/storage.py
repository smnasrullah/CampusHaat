"""File storage: local disk in development, S3 / MinIO in production. `get_storage` holds PUBLIC files (listing
photos), `get_private_storage` holds member-only files (chat attachments), `get_kyc_storage` holds NID images.

NID images are served by the admin router only. On S3 they sit in the private bucket under `kyc/`, which the public
media route never serves; locally in `storage_dir/kyc`, outside the `public/` and `private/` roots. `KycStorage`
refuses any key that is not a server-made NID key, so a tampered row can never read another file.
"""
import logging
import re
import uuid
from collections.abc import AsyncIterator
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urlsplit

from starlette.concurrency import iterate_in_threadpool, run_in_threadpool

from app.core.config import Settings, get_settings

CHUNK = 64 * 1024
log = logging.getLogger(__name__)


def media_url(key: str) -> str:
    """Public, cache-friendly URL of a stored file (served by routers/media.py)."""
    return f"{get_settings().api_prefix}/media/{key}"


class Storage(Protocol):
    async def put(self, key: str, data: bytes, content_type: str) -> None: ...

    async def get_stream(self, key: str) -> AsyncIterator[bytes]:
        """Raises FileNotFoundError before the first chunk if the key does not exist."""
        ...

    async def delete(self, key: str) -> None:
        """Deleting a missing key is not an error."""
        ...

    async def signed_url(self, key: str, expires_in: int = 300) -> str: ...


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root.resolve()

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if path == self.root or not path.is_relative_to(self.root):
            raise FileNotFoundError("invalid storage key")
        return path

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        path = self._path(key)

        def write() -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)

        await run_in_threadpool(write)

    async def get_stream(self, key: str) -> AsyncIterator[bytes]:
        path = self._path(key)
        if not path.is_file():
            raise FileNotFoundError(key)
        data = await run_in_threadpool(path.read_bytes)

        async def chunks() -> AsyncIterator[bytes]:
            for i in range(0, len(data), CHUNK):
                yield data[i : i + CHUNK]

        return chunks()

    async def delete(self, key: str) -> None:
        path = self._path(key)
        await run_in_threadpool(path.unlink, missing_ok=True)

    async def signed_url(self, key: str, expires_in: int = 300) -> str:
        return media_url(key)  # local files are public listing photos: nothing to sign


class S3Storage:
    """The bucket stays private; the API streams objects out."""

    def __init__(self, settings: Settings, client: Any = None):
        if not settings.s3_bucket:
            raise RuntimeError("STORAGE_BACKEND=s3 needs S3_BUCKET")
        self.bucket = settings.s3_bucket
        if client is None:
            import boto3
            from botocore.config import Config

            client = boto3.client(
                "s3",
                endpoint_url=settings.s3_endpoint_url or None,
                region_name=settings.s3_region,
                aws_access_key_id=settings.s3_access_key or None,
                aws_secret_access_key=settings.s3_secret_key or None,
                config=Config(signature_version="s3v4", s3={"addressing_style": "path" if settings.s3_endpoint_url else "auto"}),
            )
        self.client = client

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        await run_in_threadpool(self.client.put_object, Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    async def get_stream(self, key: str) -> AsyncIterator[bytes]:
        try:
            obj = await run_in_threadpool(self.client.get_object, Bucket=self.bucket, Key=key)
        except self.client.exceptions.NoSuchKey as e:
            raise FileNotFoundError(key) from e
        return iterate_in_threadpool(obj["Body"].iter_chunks(CHUNK))

    async def delete(self, key: str) -> None:
        await run_in_threadpool(self.client.delete_object, Bucket=self.bucket, Key=key)

    async def signed_url(self, key: str, expires_in: int = 300) -> str:
        return await run_in_threadpool(self.client.generate_presigned_url, "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=expires_in)


def describe(settings: Settings) -> str:
    """One log line naming where files go. The endpoint's host only, never keys."""
    if settings.storage_backend != "s3":
        return f"storage=local dir={settings.storage_dir}"
    host = urlsplit(settings.s3_endpoint_url).hostname if settings.s3_endpoint_url else "aws"
    return f"storage=s3 bucket={settings.s3_bucket} endpoint={host} region={settings.s3_region}"


def _reason(e: Exception) -> str:
    """The provider's error code (AccessDenied, NoSuchBucket, SignatureDoesNotMatch…) or the exception's class name."""
    response = getattr(e, "response", None)
    code = response.get("Error", {}).get("Code") if isinstance(response, dict) else None
    return f"{type(e).__name__}({code})" if code else type(e).__name__


async def self_test(store: Storage) -> str | None:
    """Write, read back and delete a tiny object. None when it works, else what failed. The key is outside listings/
    and avatars/, so the public media route can never serve it."""
    key = f"healthcheck/{uuid.uuid4().hex}"
    step = "write"
    try:
        await store.put(key, b"ok", "text/plain")
        step = "read"
        data = b"".join([chunk async for chunk in await store.get_stream(key)])
        if data != b"ok":
            return "read returned other bytes than were written"
        step = "delete"
        await store.delete(key)
    except Exception as e:  # noqa: BLE001 - any failure is the answer
        return f"{step} failed: {_reason(e)}"
    return None


async def check_on_startup(settings: Settings) -> None:
    """Say where files go; in production refuse to serve with a bucket the API cannot use (photos would 500 or vanish)."""
    print(describe(settings), flush=True)  # INFO logs are not shown by the host; this line must be
    if settings.storage_backend != "s3":
        if settings.env == "production":
            log.warning("STORAGE_BACKEND=local in production: photos live on this machine's disk, and a free or container "
                        "host's disk is wiped on deploy, restart or sleep. Use STORAGE_BACKEND=s3 unless the disk lasts.")
        return
    problem = await self_test(get_storage())
    if problem is None:
        print("storage self-test ok", flush=True)
        return
    message = f"storage self-test {problem} ({describe(settings)}): check S3_BUCKET, S3_ENDPOINT_URL, S3_REGION and the keys' permissions"
    if settings.env == "production":
        raise RuntimeError(message)
    log.warning(message)


@lru_cache
def get_storage() -> Storage:
    settings = get_settings()
    if settings.storage_backend == "s3":
        return S3Storage(settings)
    return LocalStorage(Path(settings.storage_dir) / "public")


@lru_cache
def get_private_storage() -> Storage:
    """Files only their owners may read (chat attachments). The same private bucket on S3 (the public media route
    serves listing-photo keys only); a separate folder on local disk. Always check access before streaming."""
    settings = get_settings()
    if settings.storage_backend == "s3":
        return S3Storage(settings)
    return LocalStorage(Path(settings.storage_dir) / "private")


IMAGE_TYPES = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}  # the extensions read_image_upload gives
_KYC_KEY = re.compile(r"kyc/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}(\.jpg|\.png|\.webp)")


def kyc_key(owner: uuid.UUID, ext: str) -> str:
    """A random name under the owner's folder."""
    return f"kyc/{owner}/{uuid.uuid4().hex}{ext}"


def kyc_content_type(key: str) -> str:
    m = _KYC_KEY.fullmatch(key)
    if m is None:
        raise FileNotFoundError("invalid nid key")
    return IMAGE_TYPES[m.group(1)]


class KycStorage:
    """NID images. Every call checks the key first, so nothing outside kyc/ is ever read, written or deleted."""

    def __init__(self, inner: Storage):
        self.inner = inner

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        kyc_content_type(key)
        await self.inner.put(key, data, content_type)

    async def get_stream(self, key: str) -> AsyncIterator[bytes]:
        kyc_content_type(key)
        return await self.inner.get_stream(key)

    async def delete(self, key: str) -> None:
        kyc_content_type(key)
        await self.inner.delete(key)


@lru_cache
def get_kyc_storage() -> KycStorage:
    """The private bucket on S3, so the images outlive a wiped instance disk; `storage_dir/kyc` locally (the folder
    they have always used, so existing local files stay readable)."""
    settings = get_settings()
    if settings.storage_backend == "s3":
        return KycStorage(S3Storage(settings))
    return KycStorage(LocalStorage(Path(settings.storage_dir)))
