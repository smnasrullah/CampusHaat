"""Races in hiring and contracts, on PostgreSQL (row locks). See test_money_concurrency.py for how to run them."""
import asyncio

import pytest

from app.core.db import engine
from app.services import scheduled
from tests import money_flow as mf
from tests.test_contracts import Job, status_of
from tests.test_job_features import apply, people, post
from tests.test_scheduler import age_events

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(engine.dialect.name != "postgresql", reason="needs TEST_DATABASE_URL (PostgreSQL row locks)"),
]


async def test_concurrent_hires_never_overfill_a_team(client, totp_clock):
    names = [f"f{i}" for i in range(5)]
    _, u = await people(client, totp_clock, poster=0, **dict.fromkeys(names, 0))
    p = await post(client, u["poster"], post_type="project", team_size=2)
    ids = [(await apply(client, u[n], p)).json()["id"] for n in names]
    rs = await asyncio.gather(*(client.post(f"/proposals/{i}/accept", headers=u["poster"]["headers"]) for i in ids))
    assert sorted(r.status_code for r in rs) == [201, 201, 400, 400, 400], [r.text for r in rs]
    assert len((await client.get(f"/postings/{p['id']}/contracts", headers=u["poster"]["headers"])).json()) == 2


async def test_concurrent_decisions_on_one_submission(client, totp_clock):
    job = await Job.hire(client, totp_clock)
    mid = await job.milestone()
    await job.ok("free", f"milestones/{mid}/accept")
    await job.submit(mid)
    rs = await asyncio.gather(
        job.act("client", f"milestones/{mid}/approve"), job.act("client", f"milestones/{mid}/revision", json={"reason": "one more thing"})
    )
    assert sorted(r.status_code for r in rs) == [200, 400], [r.text for r in rs]
    assert status_of(await job.view(), mid) in ("approved", "revision_requested")


async def test_dispute_opened_during_an_upload_blocks_the_submission(client, totp_clock, monkeypatch):
    """The state is checked again under the row lock, after the files were read."""
    from app.services import contracts

    job = await Job.hire(client, totp_clock)
    mid = await job.milestone()
    await job.ok("free", f"milestones/{mid}/accept")
    real = contracts.read_work_file

    async def slow_read(upload, max_bytes):
        await job.ok("client", "dispute", json={"reason": "opened while uploading"})
        return await real(upload, max_bytes)

    monkeypatch.setattr(contracts, "read_work_file", slow_read)
    r = await job.submit(mid)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "contract_not_active", r.text
    assert status_of(await job.view(), mid) == "pending"


async def test_concurrent_auto_complete_and_confirm_release_once(client, totp_clock):
    w = await mf.world(client, totp_clock)
    oid, _ = await mf.delivered(client, w)
    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.models import Order
    from app.models.base import utcnow

    async with SessionLocal() as db:
        (await db.execute(select(Order))).scalar_one().delivered_at = utcnow().replace(year=utcnow().year - 1)
        await db.commit()
    await age_events(oid, 100)
    await asyncio.gather(
        scheduled.auto_complete(), scheduled.auto_complete(), client.post(f"/orders/{oid}/confirm-received", headers=w["buyer"]["headers"])
    )
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["status"] == "completed"
    assert (await mf.recon(client, w))["ok"] is True
