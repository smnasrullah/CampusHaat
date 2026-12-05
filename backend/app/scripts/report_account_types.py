"""Before / during migration 0012: which accounts the move from roles to account types cannot carry over silently.

    python -m app.scripts.report_account_types      # against DATABASE_URL, before `alembic upgrade 0012`

Prints account ids and role names only (never an email, phone or name). Migration 0012 logs the same report.

- multi_role: accounts holding more than one APPROVED role. Each becomes ONE account of its highest type
  (admin > delivery > shop > user); the other roles are not merged anywhere. The person signs up again for the others.
- applications_left_behind: delivery / shop applications (any non-approved status) on an account that becomes a
  `user` account. The delivery_profiles / shops rows stay untouched; they no longer give that account anything.
- closed_user_accounts: `user` accounts in CLOSED. Some were closed only because the NID was missing, which no
  longer applies to users; the migration cannot tell why, so an admin decides (Admin > Users > Reopen).
"""
from __future__ import annotations

import asyncio
from collections import defaultdict

import sqlalchemy as sa

PRIORITY = ("admin", "delivery", "shop", "user")  # highest first


def primary_type(approved: list[str]) -> str:
    return next((t for t in PRIORITY if t in approved), "user")


def collect(conn: sa.Connection) -> dict[str, list]:
    """Needs the pre-0012 schema (user_roles). Synchronous connection (alembic's op.get_bind(), or run_sync)."""
    roles: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for uid, role, status in conn.execute(sa.text("SELECT user_id, role, status FROM user_roles ORDER BY user_id, role")):
        roles[str(uid)].append((role, status))
    users = [(str(uid), status) for uid, status in conn.execute(sa.text("SELECT id, status FROM users ORDER BY created_at, id"))]
    out: dict[str, list] = {"multi_role": [], "applications_left_behind": [], "closed_user_accounts": []}
    for uid, status in users:
        held = roles.get(uid, [])
        approved = sorted(r for r, s in held if s == "approved")
        kind = primary_type(approved)
        if len(approved) > 1:
            out["multi_role"].append({"account_id": uid, "approved_roles": approved, "becomes": kind})
        if kind == "user":
            for r, s in held:
                if r in ("delivery", "shop") and s != "approved":
                    out["applications_left_behind"].append({"account_id": uid, "role": r, "status": s})
            if status == "closed":
                out["closed_user_accounts"].append({"account_id": uid})
    return out


def lines(report: dict[str, list]) -> list[str]:
    if not any(report.values()):
        return ["account types: nothing to report (no account held several roles, no application left behind, no closed user account)"]
    out = []
    for key, rows in report.items():
        out.append(f"account types: {key}: {len(rows)}")
        out.extend(f"  {row}" for row in rows)
    return out


async def _main() -> None:
    from app.core.db import engine

    async with engine.connect() as conn:
        report = await conn.run_sync(collect)
    print("\n".join(lines(report)))


if __name__ == "__main__":
    asyncio.run(_main())
