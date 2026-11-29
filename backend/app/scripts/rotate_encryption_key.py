"""Re-encrypt every Fernet-encrypted column with the newest key (ENCRYPTION_KEY rotation).

Procedure (docs/06-SECURITY.md, "Rotating ENCRYPTION_KEY"):
  1. make secrets  -> take the new ENCRYPTION_KEY value
  2. .env: ENCRYPTION_KEYS=<new>,<old>   (newest FIRST; the API now writes with <new> and reads both)
  3. deploy / restart the API
  4. python -m app.scripts.rotate_encryption_key --dry-run    (counts what would change)
     python -m app.scripts.rotate_encryption_key              (re-encrypts in batches, commits per batch)
  5. the script ends with a verify pass: every value must decrypt with <new> alone
  6. .env: ENCRYPTION_KEYS=<new>   -> deploy. Keep <old> in the offline backup until old DB backups expire.

Safe to interrupt and re-run: rows already on the newest key are skipped. Never prints plaintext.
Columns are found automatically: every column whose name ends in `_enc`.
"""
from __future__ import annotations

import argparse
import asyncio
import sys

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from sqlalchemy import Table, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import SessionLocal
from app.core.security import encryption_keys
from app.models import Base


def encrypted_columns() -> list[tuple[Table, str]]:
    out = []
    for table in Base.metadata.sorted_tables:
        for col in table.columns:
            if col.name.endswith("_enc"):
                out.append((table, col.name))
    return out


def _pk(table: Table):
    cols = list(table.primary_key.columns)
    if len(cols) != 1:
        raise SystemExit(f"{table.name}: composite primary keys are not supported")
    return cols[0]


async def rotate_column(db: AsyncSession, table: Table, col: str, newest: Fernet, mf: MultiFernet, batch: int, dry_run: bool) -> tuple[int, int]:
    pk, c = _pk(table), table.c[col]
    last, changed, seen = None, 0, 0
    while True:
        q = select(pk, c).where(c.is_not(None)).order_by(pk).limit(batch)
        if last is not None:
            q = q.where(pk > last)
        rows = (await db.execute(q)).all()
        if not rows:
            break
        for key, token in rows:
            seen += 1
            if not token:
                continue
            try:
                newest.decrypt(token.encode())
                continue  # already on the newest key
            except InvalidToken:
                pass
            new_token = mf.rotate(token.encode()).decode()  # raises InvalidToken if no configured key can read it
            changed += 1
            if not dry_run:
                await db.execute(update(table).where(pk == key).values({col: new_token}))
        last = rows[-1][0]
        if not dry_run:
            await db.commit()
    return seen, changed


async def verify_all(db: AsyncSession, newest: Fernet) -> int:
    bad = 0
    for table, col in encrypted_columns():
        c = table.c[col]
        for (token,) in (await db.execute(select(c).where(c.is_not(None)))).all():
            if not token:
                continue
            try:
                newest.decrypt(token.encode())
            except InvalidToken:
                bad += 1
    return bad


async def run(batch: int = 500, dry_run: bool = False, keys: list[str] | None = None) -> dict:
    keys = keys or encryption_keys()
    newest = Fernet(keys[0].encode())
    mf = MultiFernet([Fernet(k.encode()) for k in keys])
    report: dict = {"columns": {}, "unreadable_after": None}
    async with SessionLocal() as db:
        for table, col in encrypted_columns():
            seen, changed = await rotate_column(db, table, col, newest, mf, batch, dry_run)
            report["columns"][f"{table.name}.{col}"] = {"values": seen, "re_encrypted" if not dry_run else "would_re_encrypt": changed}
        if not dry_run:
            report["unreadable_after"] = await verify_all(db, newest)
    return report


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="count, change nothing")
    ap.add_argument("--batch", type=int, default=500)
    args = ap.parse_args()
    if len(encryption_keys()) < 2:
        print("Only one key configured. Set ENCRYPTION_KEYS=<new>,<old> first (see --help).")
    report = asyncio.run(run(args.batch, args.dry_run))
    for name, info in report["columns"].items():
        print(f"  {name:45s} {info}")
    if report["unreadable_after"]:
        print(f"FAILED: {report['unreadable_after']} values still not readable with the newest key. Do NOT remove the old key.")
        return 1
    print("Dry run, nothing changed." if args.dry_run else "Done. Every value is readable with the newest key; the old key can be removed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
