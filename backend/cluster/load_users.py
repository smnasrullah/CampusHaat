"""python -m cluster.load_users OUT.json : users in chatting pairs (via the load balancer), for infra/loadtest/chat.js."""
import asyncio
import json
import os
import sys
from pathlib import Path

import httpx

from cluster.seed import make_users


async def main(out: str) -> None:
    count = int(os.environ.get("SOCKETS", "100"))
    users = await make_users(count + count % 2)
    async with httpx.AsyncClient(base_url=os.environ["CLUSTER_LB"] + "/api/v1", timeout=30) as c:
        for a, b in zip(users[::2], users[1::2], strict=True):
            r = await c.post("/conversations", headers={"Authorization": f"Bearer {a['token']}"}, json={"other_user_id": b["id"]})
            r.raise_for_status()
            a["conversation"] = b["conversation"] = r.json()["id"]
            # strangers' direct chats are message requests: the partner accepts, so both may send freely
            (await c.post(f"/conversations/{a['conversation']}/request/accept", headers={"Authorization": f"Bearer {b['token']}"})).raise_for_status()
    Path(out).write_text(json.dumps(users), encoding="utf-8")
    print(f"{len(users)} users in {len(users) // 2} conversations")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
