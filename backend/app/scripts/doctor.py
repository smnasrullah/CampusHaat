"""Why is the site empty or broken? Checks what the pages need:   python -m app.scripts.doctor   (make doctor)

API reachable, database reachable, migrations at head, reference data seeded. Exit code 1 if anything fails.
"""
import argparse
import asyncio
import sys
from pathlib import Path

import httpx
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.core.db import SessionLocal, engine
from app.services import readiness

BACKEND = Path(__file__).resolve().parents[2]
DEFAULT_API = "http://127.0.0.1:8000"
Row = tuple[bool, str, str]  # (ok, what, detail / what to do)


def head_revision() -> str:
    config = Config()
    config.set_main_option("script_location", str(BACKEND / "alembic"))
    return ScriptDirectory.from_config(config).get_current_head() or ""


async def check_api(url: str) -> list[Row]:
    try:
        async with httpx.AsyncClient(base_url=url, timeout=readiness.TIMEOUT, trust_env=False) as client:
            (await client.get("/health")).raise_for_status()
            ready = await client.get("/health/ready")
    except httpx.HTTPError as exc:
        return [(False, f"API reachable at {url}", f"{type(exc).__name__}: start it with `make api` (or `make dev`)")]
    rows: list[Row] = [(True, f"API reachable at {url}", "")]
    # the API may read another database than this shell does (.env, DATABASE_URL), so ask it too
    detail = "" if ready.status_code == 200 else f"HTTP {ready.status_code} {ready.text[:200]}"
    rows.append((ready.status_code == 200, "API says it is ready (/health/ready)", detail))
    return rows


async def check_database() -> list[Row]:
    async def read() -> tuple[str | None, dict[str, int] | None]:
        async with engine.connect() as conn:
            current = await conn.run_sync(lambda c: MigrationContext.configure(c).get_current_revision())
        try:
            async with SessionLocal() as db:
                return current, await readiness.reference_counts(db)
        except Exception:  # tables missing: nothing was migrated
            return current, None

    where = engine.url.render_as_string(hide_password=True)
    try:
        current, counts = await asyncio.wait_for(read(), readiness.TIMEOUT)
    except Exception as exc:
        return [(False, f"database reachable ({where})", f"{type(exc).__name__}: start it with `make db-up` and check DATABASE_URL in .env")]
    head = head_revision()
    rows: list[Row] = [
        (True, f"database reachable ({where})", ""),
        (current == head, f"migrations at head ({head})", "" if current == head else f"database is at {current or 'nothing'}: run `make migrate`"),
    ]
    for name, count in (counts or {"institutions": 0, "areas": 0, "categories": 0}).items():
        rows.append((count > 0, f"{name}: {count}", "" if count else readiness.SEED_HINT))
    return rows


async def run(api: str) -> list[Row]:
    try:
        return [*await check_api(api), *await check_database()]
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default=DEFAULT_API, help=f"where the API should be (default {DEFAULT_API})")
    rows = asyncio.run(run(parser.parse_args(argv).api.rstrip("/")))
    for ok, what, detail in rows:
        print(f"[{' OK ' if ok else 'FAIL'}] {what}" + (f"  ->  {detail}" if detail else ""))
    if any(what == "institutions: 0" for _, what, _ in rows):
        print("\n!!! NO INSTITUTIONS: sign-up cannot work (the university list is empty). " + readiness.SEED_HINT + " !!!")
    failed = sum(not ok for ok, _, _ in rows)
    print(f"\n{failed} problem(s)" if failed else "\nall good")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
