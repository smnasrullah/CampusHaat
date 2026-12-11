"""Can this machine reach the database in DATABASE_URL?   python -m app.scripts.check_db

DNS -> connect -> SELECT 1 -> server version -> tables. Reads only. The password is never printed, and an error is
named by its class, never by its message. Exit code 1 if anything fails. For the whole site use `make doctor`.
"""
import asyncio
import socket
import sys
import time

from sqlalchemy import inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import db
from app.core.config import Settings, get_settings

HINTS = {
    "InvalidPasswordError": "পাসওয়ার্ড ভুল। পাসওয়ার্ডে বিশেষ চিহ্ন থাকলে URL-encode করুন (@ → %40, # → %23)।",
    "InvalidAuthorizationSpecificationError": "ইউজার নাম বা SSL সেটিং ভুল। Supabase pooler-এ ইউজার হবে postgres.<project-ref>।",
    "InvalidCatalogNameError": "এই নামের ডাটাবেস নেই। URL-এর শেষ অংশ দেখুন।",
    "gaierror": "হোস্টের নাম পাওয়া যায়নি। হোস্ট বানান দেখুন; Supabase-এর direct হোস্ট IPv6-only, Session pooler URL দিন।",
    "ConnectionRefusedError": "ওই হোস্ট/পোর্টে কেউ শুনছে না। ডাটাবেস চালু আছে কিনা দেখুন (লোকালে: make db-up)।",
    "TimeoutError": "সংযোগের সময় শেষ। হোস্ট/পোর্ট ভুল, ফায়ারওয়াল, বা IPv6-only হোস্ট (Session pooler URL দিন)।",
    "OSError": "নেটওয়ার্কে পৌঁছানো যাচ্ছে না। হোস্ট/পোর্ট ও ইন্টারনেট দেখুন।",
    "ConnectionDoesNotExistError": "সার্ভার সংযোগ কেটে দিয়েছে। DB_SSL=require এবং pooler পোর্ট (5432 session / 6543 transaction) দেখুন।",
    "ConnectionResetError": "সার্ভার সংযোগ কেটে দিয়েছে। DB_SSL=require এবং pooler পোর্ট (5432 session / 6543 transaction) দেখুন।",
    "DuplicatePreparedStatementError": "transaction pooler-এ statement cache চালু আছে। DB_POOLER=transaction দিন।",
    "TooManyConnectionsError": "সংযোগের সীমা শেষ। DB_POOL_SIZE / DB_MAX_OVERFLOW কমান।",
    "ArgumentError": "DATABASE_URL পড়া যাচ্ছে না। আকার: postgresql+asyncpg://user:password@host:5432/dbname",
}
OTHER_HINT = "উপরের error-এর নাম দিয়ে docs/TROUBLESHOOTING.md দেখুন।"
TABLES = ("users", "alembic_version")


def _step(ok: bool, what: str) -> None:
    print(f" {'✔' if ok else '✘'}  {what}")


def _fail(what: str, exc: Exception) -> int:
    name = db.error_name(exc)
    _step(False, f"{what}: {name}")
    print(f"    সমাধান: {HINTS.get(name, OTHER_HINT)}")
    return 1


async def run(settings: Settings) -> int:
    sqlite = settings.database_url.startswith("sqlite")
    try:
        url = make_url(settings.database_url)
        print(f"DATABASE_URL: {url.render_as_string(hide_password=True)}")
        if not sqlite:
            print(f"pooler={db.pooler_mode(settings)} ssl={settings.db_ssl or 'asyncpg default (prefer)'}")
            await asyncio.get_running_loop().getaddrinfo(url.host, url.port or 5432, type=socket.SOCK_STREAM)
            _step(True, "DNS")
        engine = create_async_engine(settings.database_url, **db.engine_options(settings))
    except Exception as exc:
        return _fail("DNS" if isinstance(exc, OSError) else "DATABASE_URL", exc)
    stage = "connect"
    try:
        start = time.perf_counter()
        async with engine.connect() as conn:
            _step(True, f"connect ({(time.perf_counter() - start) * 1000:.0f} ms)")
            stage = "SELECT 1"
            await conn.execute(text("SELECT 1"))
            _step(True, stage)
            stage = "server version"
            version = (await conn.execute(text("SELECT sqlite_version()" if sqlite else "SHOW server_version"))).scalar_one()
            _step(True, f"server version {version}")
            stage = "tables"
            names = set(await conn.run_sync(lambda c: inspect(c).get_table_names()))
        if missing := [t for t in TABLES if t not in names]:
            _step(False, f"tables missing: {', '.join(missing)}")
            print("    সমাধান: migration চালান: alembic upgrade head")
            return 1
        _step(True, f"tables ({len(names)})")
    except Exception as exc:
        return _fail(stage, exc)
    finally:
        await engine.dispose()
    print("DB connection OK")
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Bangla hints on a redirected Windows console
    try:
        settings = get_settings()
    except Exception as exc:  # a settings error would echo the values
        print(f" ✘  settings: {type(exc).__name__}")
        return 1
    return asyncio.run(run(settings))


if __name__ == "__main__":
    sys.exit(main())
