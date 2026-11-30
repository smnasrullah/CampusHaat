"""Signed-in users written straight into the THROWAWAY cluster database (sign-up needs an authenticator app or a Gmail code).

Refuses to run anywhere else: no test data in a real database (CLAUDE.md).
"""
import os
import uuid

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.security import blind_index, create_jwt, encrypt_str
from app.models import User, UserSession
from app.models.enums import AccountStatus


def guard() -> None:
    s = get_settings()
    if os.environ.get("CH_THROWAWAY") != "yes" or s.env != "test" or not s.database_url.endswith("_cluster"):
        raise SystemExit("cluster/seed.py only writes to the throwaway database of docker-compose.chattest.yml")


async def make_users(count: int) -> list[dict]:
    guard()
    users = []
    async with SessionLocal() as db:
        for _ in range(count):
            n = uuid.uuid4().hex
            u = User(
                id=uuid.uuid4(), email_enc=encrypt_str(f"{n}@cluster.invalid"), email_idx=blind_index(n), phone_enc=encrypt_str(n[:14]),
                phone_idx=blind_index("p" + n), password_hash="!", full_name=f"Cluster {n[:6]}", status=AccountStatus.ACTIVE,
            )
            session = UserSession(id=uuid.uuid4(), user_id=u.id)
            db.add(u)
            await db.flush()
            db.add(session)
            token = create_jwt(str(u.id), "access", 60, {"sid": str(session.id)})
            users.append({"id": str(u.id), "session": str(session.id), "token": token})
        await db.commit()
    return users
