"""The other person's photo shows in a chat with them (Phase 23-1)."""
from tests import helpers as h
from tests.test_job_features import people


async def test_a_direct_chat_carries_the_other_persons_photo(client, totp_clock):
    _, u = await people(client, totp_clock, a=0, b=0)
    key = (await client.put("/me/avatar", headers=u["b"]["headers"], files={"file": ("b.png", h.png(), "image/png")})).json()["profile"]["avatar_url"]
    r = await client.post("/conversations", headers=u["a"]["headers"], json={"other_user_id": u["b"]["id"], "kind": "direct"})
    assert r.status_code == 201, r.text
    [other] = r.json()["participants"]
    assert other["avatar_url"] == key
