"""Writes are committed before the client is answered (Phase 0 bug F1); the profile form can reload what it saved (F3)."""
import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.main import app
from tests import helpers as h


async def test_commit_happens_before_the_response_starts(client, totp_clock, monkeypatch):
    u = await h.register(client, totp_clock)
    order: list[str] = []
    real_commit = AsyncSession.commit

    async def commit(self):
        await real_commit(self)
        order.append("commit")

    monkeypatch.setattr(AsyncSession, "commit", commit)

    async def spy(scope, receive, send):
        async def tracking_send(message):
            if message["type"] == "http.response.start":
                order.append("response")
            await send(message)

        await app(scope, receive, tracking_send)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=spy), base_url="http://test/api/v1") as c:
        r = await c.patch("/me", headers=u["headers"], json={"full_name": "Committed First", "bio": "keep me", "skills": ["python"]})
    assert r.status_code == 200, r.text
    assert "commit" in order and order.index("commit") < order.index("response"), order

    me = (await client.get("/me", headers=u["headers"])).json()
    assert me["profile"]["bio"] == "keep me" and me["profile"]["skills"] == ["python"]
