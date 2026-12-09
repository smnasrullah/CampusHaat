"""Why is the site empty or broken? Checks what the pages need:   python -m app.scripts.doctor   (make doctor)

.env present, secrets usable, database reachable and migrated to head, reference data seeded, API reachable and ready,
and the API the web server proxies to answering. Exit code 1 if anything fails. The chat encryption keys and the feedback link are checked too. Secrets are never printed.
"""
import argparse
import asyncio
import os
import sys
from pathlib import Path

import httpx

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.services import readiness

BACKEND = Path(__file__).resolve().parents[2]
ROOT = BACKEND.parent
DEFAULT_API = "http://127.0.0.1:8000"
Row = tuple[bool, str, str]  # (ok, what, detail / what to do)


def check_env_file() -> Row:
    if any(p.is_file() for p in (ROOT / ".env", BACKEND / ".env")):
        return True, ".env present", ""
    configured = "SECRET_KEY" in os.environ  # a container gets its settings from the environment instead
    return configured, ".env present", "settings come from the environment" if configured else "copy .env.example to .env and fill it (make secrets)"


def check_secrets() -> Row:
    settings = get_settings()
    problems = settings.secret_problems()
    if settings.env == "production":
        problems += [p for p in settings.production_problems() if p.startswith(("SECRET_KEY", "HMAC_KEY", "ENCRYPTION_KEY"))]
    if problems:
        return False, "secrets valid", "; ".join(problems) + " - generate with `make secrets`"
    defaults = [n.upper() for n in ("secret_key", "hmac_key") if getattr(settings, n) == type(settings).model_fields[n].default]
    if not (settings.encryption_key or settings.encryption_keys):
        defaults.append("ENCRYPTION_KEY")
    return True, "secrets valid", f"development defaults in use: {', '.join(defaults)}" if defaults else ""


def check_chat_keys() -> Row:
    """MESSAGE_MASTER_KEYS wraps the per-conversation keys (docs/06-SECURITY.md "Chat encryption"). Without it a
    development machine uses a fixed public key, which protects nothing; production refuses to start."""
    settings = get_settings()
    problems = settings.message_key_problems()
    if not problems:
        return True, "chat encryption keys (MESSAGE_MASTER_KEYS)", ""
    unset = not settings.message_keys
    if unset and settings.env != "production":
        return True, "chat encryption keys (MESSAGE_MASTER_KEYS)", "development key in use (public, protects nothing): set it with `make secrets`"
    return False, "chat encryption keys (MESSAGE_MASTER_KEYS)", "; ".join(problems) + " - generate with `make secrets`"


def check_origins() -> Row:
    """FRONTEND_BASE_URL (links in emails) must be a site CORS_ORIGINS lets in (docs/TROUBLESHOOTING.md)."""
    problems = get_settings().origin_problems()
    return True, "site address (FRONTEND_BASE_URL in CORS_ORIGINS)", "; ".join(problems)


def check_feedback_link() -> Row:
    """The footer shows FEEDBACK_FORM_URL as the words "Google Form"; empty hides it (the setting itself refuses non-https)."""
    url = get_settings().feedback_form_url
    return True, "footer feedback link (FEEDBACK_FORM_URL)", "" if url else "empty: the footer shows no feedback link"


async def _get(base: str, path: str) -> httpx.Response:
    async with httpx.AsyncClient(base_url=base, timeout=readiness.TIMEOUT, trust_env=False) as client:
        return await client.get(path)


async def check_api(url: str) -> list[Row]:
    try:
        (await _get(url, "/health")).raise_for_status()
        ready = await _get(url, "/health/ready")
    except httpx.HTTPError as exc:
        return [(False, f"API reachable at {url}", f"{type(exc).__name__}: start it with `make api` (or `make dev`)")]
    # the API may read another database than this shell does (.env, DATABASE_URL), so ask it too
    detail = "" if ready.status_code == 200 else f"HTTP {ready.status_code} {ready.text[:200]}"
    return [(True, f"API reachable at {url}", ""), (ready.status_code == 200, "API says it is ready (/health/ready)", detail)]


async def check_database() -> list[Row]:
    where = engine.url.render_as_string(hide_password=True)
    try:
        current = await asyncio.wait_for(readiness.current_revision(), readiness.TIMEOUT)
    except Exception as exc:
        return [(False, f"database reachable ({where})", f"{type(exc).__name__}: {readiness.DATABASE_HINT}")]
    try:
        async with SessionLocal() as db:
            counts = await asyncio.wait_for(readiness.reference_counts(db), readiness.TIMEOUT)
    except Exception:  # tables missing: nothing was migrated
        counts = {"institutions": 0, "areas": 0, "categories": 0}
    problem = readiness.schema_problem(current)
    rows: list[Row] = [
        (True, f"database reachable ({where})", ""),
        (problem is None, f"migrations at head ({readiness.head_revision()})", problem or ""),
    ]
    return rows + [(count > 0, f"{name}: {count}", "" if count else readiness.SEED_HINT) for name, count in counts.items()]


def proxy_target() -> str:
    """Where the Vite dev server sends /api (vite.config.ts): VITE_API_TARGET, else the default."""
    if value := os.environ.get("VITE_API_TARGET"):
        return value
    for name in (".env.development.local", ".env.local", ".env.development", ".env"):
        path = ROOT / "frontend" / name
        if path.is_file():
            for line in path.read_text(encoding="utf-8").splitlines():
                key, _, value = line.partition("=")
                if key.strip() == "VITE_API_TARGET" and value.strip():
                    return value.strip().strip("\"'")
    return DEFAULT_API


async def check_web(web: str | None) -> list[Row]:
    target = proxy_target()
    checks = [(f"web proxy target reachable ({target})", target, "/health", "nothing answers where the web server sends /api: start the API, or fix VITE_API_TARGET")]
    if web:
        checks.append((f"API answers through the web server ({web})", web, "/api/v1/auth/config", "start the web server (`make web`, or the compose stack)"))
    rows: list[Row] = []
    for what, base, path, hint in checks:
        try:
            (await _get(base, path)).raise_for_status()
            rows.append((True, what, ""))
        except httpx.HTTPError as exc:
            rows.append((False, what, f"{type(exc).__name__}: {hint}"))
    return rows


async def run(api: str, web: str | None = None) -> list[Row]:
    try:
        return [check_env_file(), check_secrets(), check_chat_keys(), check_origins(), check_feedback_link(), *await check_database(), *await check_api(api), *await check_web(web)]
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default=DEFAULT_API, help=f"where the API should be (default {DEFAULT_API})")
    parser.add_argument("--web", help="also check through a running web server, e.g. http://localhost:8080")
    args = parser.parse_args(argv)
    rows = asyncio.run(run(args.api.rstrip("/"), args.web.rstrip("/") if args.web else None))
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # a redirected Windows console would otherwise refuse the marks
    width = max(len(what) for _, what, _ in rows)
    for ok, what, detail in rows:
        print(f" {'✔' if ok else '✘'}  {what.ljust(width)}  {detail}".rstrip())
    if any(what == "institutions: 0" for _, what, _ in rows):
        print("\n!!! NO INSTITUTIONS: sign-up cannot work (the university list is empty). " + readiness.SEED_HINT + " !!!")
    failed = sum(not ok for ok, _, _ in rows)
    print(f"\n{failed} problem(s)" if failed else "\nall good")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
