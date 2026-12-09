"""Daily database dump (pg_dump, custom format). One file per UTC day; old ones are deleted.

The dump holds the whole database (PII columns and chat messages stay encrypted, names do not): the folder is private
to the app user. It does NOT contain uploaded files (NID images, photos, work files) or the encryption keys.
BACKUP_OFFSITE=s3 also copies it to the private bucket under backups/ (needed where the local disk is wiped on every
deploy, restart or sleep, as on Render); without it the dump stays on this machine.
"""
from __future__ import annotations

import os
import subprocess  # noqa: S404 - fixed program and arguments, no shell
from datetime import timedelta
from pathlib import Path

from sqlalchemy.engine import make_url
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.models.base import utcnow

PREFIX, SUFFIX = "campushaat-", ".dump"


class BackupError(RuntimeError):
    pass


def command(database_url: str, target: Path) -> tuple[list[str], dict[str, str]]:
    """(argv, extra environment). The password goes through the environment, never the argument list."""
    url = make_url(database_url)
    argv = ["pg_dump", "--format=custom", "--no-owner", "--no-password", "--file", str(target)]
    for flag, value in (("--host", url.host), ("--port", url.port), ("--username", url.username)):
        if value:
            argv += [flag, str(value)]
    argv.append(str(url.database))
    return argv, {"PGPASSWORD": str(url.password)} if url.password else {}


def _dump(database_url: str, target: Path, timeout: int) -> None:
    argv, env = command(database_url, target)
    try:
        done = subprocess.run(argv, env={**os.environ, **env}, capture_output=True, timeout=timeout, check=False)  # noqa: S603
    except FileNotFoundError as e:
        raise BackupError("pg_dump is not installed") from e
    except subprocess.TimeoutExpired as e:
        raise BackupError("pg_dump timed out") from e
    if done.returncode != 0:
        raise BackupError(f"pg_dump failed ({done.returncode}): {done.stderr.decode(errors='replace').strip()[-300:]}")


def prune(folder: Path, keep_days: int) -> int:
    """Delete dumps dated before the retention window (by the date in the name, not the file time)."""
    oldest = f"{PREFIX}{(utcnow() - timedelta(days=keep_days - 1)):%Y%m%d}{SUFFIX}"
    old = [p for p in folder.glob(f"{PREFIX}????????{SUFFIX}") if p.name < oldest]
    for p in old:
        p.unlink(missing_ok=True)
    return len(old)


OFFSITE_PREFIX = "backups/"  # in the private bucket; the public media route serves listings/ and avatars/ keys only


def _s3_client():
    from app.core.storage import S3Storage

    return S3Storage(get_settings()).client


def _offsite_has(client, bucket: str, key: str) -> bool:
    from botocore.exceptions import ClientError

    try:
        client.head_object(Bucket=bucket, Key=key)
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise
    return True


def _offsite_prune(client, bucket: str, keep_days: int) -> int:
    oldest = f"{OFFSITE_PREFIX}{PREFIX}{(utcnow() - timedelta(days=keep_days - 1)):%Y%m%d}{SUFFIX}"
    listed = client.list_objects_v2(Bucket=bucket, Prefix=f"{OFFSITE_PREFIX}{PREFIX}").get("Contents", [])
    old = [o["Key"] for o in listed if o["Key"].endswith(SUFFIX) and o["Key"] < oldest]
    for key in old:
        client.delete_object(Bucket=bucket, Key=key)
    return len(old)


async def run_daily() -> dict[str, int]:
    """Make today's dump unless it exists (here, or off-site with BACKUP_OFFSITE=s3, so an instance that wakes with an
    empty disk several times a day dumps once). Safe to call any number of times a day."""
    s = get_settings()
    if not s.database_url.startswith("postgresql"):
        return {"created": 0, "unsupported_database": 1}
    folder = Path(s.backup_dir)
    folder.mkdir(parents=True, exist_ok=True)
    folder.chmod(0o700)
    name = f"{PREFIX}{utcnow():%Y%m%d}{SUFFIX}"
    target = folder / name
    offsite = s.backup_offsite == "s3"
    client = _s3_client() if offsite else None
    key = f"{OFFSITE_PREFIX}{name}"
    if offsite and await run_in_threadpool(_offsite_has, client, s.s3_bucket, key):
        return {"created": 0, "pruned": prune(folder, s.backup_keep_days), "uploaded": 0,
                "pruned_offsite": await run_in_threadpool(_offsite_prune, client, s.s3_bucket, s.backup_keep_days)}
    created = 0
    if not target.exists():
        partial = target.with_suffix(".part")  # a half-written dump never looks like a finished one
        partial.unlink(missing_ok=True)
        try:
            await run_in_threadpool(_dump, s.database_url, partial, s.backup_timeout_seconds)
            if not partial.is_file() or partial.stat().st_size == 0:
                raise BackupError("pg_dump wrote nothing")
            partial.chmod(0o600)
            partial.replace(target)
        finally:
            partial.unlink(missing_ok=True)
        created = 1
    counts = {"created": created, "pruned": prune(folder, s.backup_keep_days)}
    if offsite:
        # streamed in parts by boto3; the bucket is private (the API streams objects out, never public URLs)
        await run_in_threadpool(client.upload_file, str(target), s.s3_bucket, key, ExtraArgs={"ContentType": "application/octet-stream"})
        counts |= {"uploaded": 1, "pruned_offsite": await run_in_threadpool(_offsite_prune, client, s.s3_bucket, s.backup_keep_days)}
    return counts
