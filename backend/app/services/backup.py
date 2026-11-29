"""Daily database dump (pg_dump, custom format). One file per UTC day; old ones are deleted.

The dump holds the whole database (PII columns stay encrypted, names and messages do not): the folder is private to
the app user. It does NOT contain uploaded files (NID images, photos, work files) or the encryption keys, and it stays
on this machine until off-site copying is set up (docs/09, Phase 11).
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


async def run_daily() -> dict[str, int]:
    """Make today's dump unless it exists. Safe to call any number of times a day."""
    s = get_settings()
    if not s.database_url.startswith("postgresql"):
        return {"created": 0, "unsupported_database": 1}
    folder = Path(s.backup_dir)
    folder.mkdir(parents=True, exist_ok=True)
    folder.chmod(0o700)
    target = folder / f"{PREFIX}{utcnow():%Y%m%d}{SUFFIX}"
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
    return {"created": created, "pruned": prune(folder, s.backup_keep_days)}
