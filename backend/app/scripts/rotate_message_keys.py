"""Re-wrap every conversation data key with the newest MESSAGE_MASTER_KEYS entry (chat master-key rotation).

Messages are NOT re-encrypted: they are encrypted with per-conversation data keys, and only those small keys are
wrapped by the master key. Rotating therefore touches one row per conversation.

Procedure (docs/06-SECURITY.md, "Chat encryption"):
  1. make secrets  -> take the new MESSAGE_MASTER_KEYS value
  2. .env: MESSAGE_MASTER_KEYS=<new>,<old>   (newest FIRST; new conversations are wrapped with <new>, both are read)
  3. deploy / restart the API
  4. python -m app.scripts.rotate_message_keys --dry-run    (counts what would change)
     python -m app.scripts.rotate_message_keys              (re-wraps in batches, commits per batch)
  5. the script ends with a verify pass: every data key must unwrap with <new> alone
  6. .env: MESSAGE_MASTER_KEYS=<new>   -> deploy. Keep <old> in the offline key backup until old DB backups expire.

Safe to interrupt and re-run: rows already wrapped by the newest key (kek_id) are skipped. Never prints a key.
"""
from __future__ import annotations

import argparse
import asyncio
import sys

from sqlalchemy import select

from app.core import msgcrypto
from app.core.db import SessionLocal
from app.models import ConversationKey
from app.services import chat_keys


async def run(batch: int = 500, dry_run: bool = False) -> dict:
    keys = msgcrypto.master_keys()
    w = msgcrypto.FernetWrapper(keys)
    newest_only = msgcrypto.FernetWrapper(keys[:1])
    seen = changed = 0
    async with SessionLocal() as db:
        last = None
        while True:
            q = select(ConversationKey).order_by(ConversationKey.id).limit(batch)
            if last is not None:
                q = q.where(ConversationKey.id > last)
            rows = (await db.execute(q)).scalars().all()
            if not rows:
                break
            for row in rows:
                seen += 1
                if row.kek_id == w.kek_id:
                    continue
                changed += 1
                if not dry_run:
                    row.wrapped_dek, row.kek_id = w.rewrap(row.wrapped_dek), w.kek_id
            last = rows[-1].id
            if not dry_run:
                await db.commit()
        bad = None
        if not dry_run:
            bad = 0
            for (token,) in (await db.execute(select(ConversationKey.wrapped_dek))).all():
                try:
                    newest_only.unwrap(token)
                except msgcrypto.DecryptError:
                    bad += 1
    chat_keys.forget()
    return {"conversation_keys": seen, "would_rewrap" if dry_run else "rewrapped": changed, "unreadable_after": bad}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="count, change nothing")
    ap.add_argument("--batch", type=int, default=500)
    args = ap.parse_args()
    if len(msgcrypto.master_keys()) < 2:
        print("Only one key configured. Set MESSAGE_MASTER_KEYS=<new>,<old> first (see --help).")
    report = asyncio.run(run(args.batch, args.dry_run))
    print(f"  {report}")
    if report["unreadable_after"]:
        print(f"FAILED: {report['unreadable_after']} data keys still need an old master key. Do NOT remove it.")
        return 1
    print("Dry run, nothing changed." if args.dry_run else "Done. Every data key unwraps with the newest master key; the old one can be removed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
