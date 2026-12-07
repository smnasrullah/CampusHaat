"""Contract state machine (pure) and the workspace over HTTP: milestones, delivery, payment record, disputes, reviews."""
import itertools

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.core.errors import AppError
from app.models import AuditLog, LedgerTransaction, User
from app.models.enums import ContractStatus as C
from app.models.enums import MilestoneStatus as M
from app.services import contract_state as st
from tests import helpers as h
from tests.test_job_features import apply, people, post

PDF = b"%PDF-1.7\n% test deliverable\n"


# ------------------------------------------------------------------ pure rules
def allowed_contract(a, b, actor) -> bool:
    try:
        st.check_contract(a, b, actor)
        return True
    except AppError:
        return False


def allowed_milestone(contract, a, b, actor) -> bool:
    try:
        st.check_milestone(contract, a, b, actor)
        return True
    except AppError:
        return False


def test_contract_table_is_exactly_this():
    client, free, admin = st.CLIENT, st.FREELANCER, st.ADMIN
    expected = {
        (C.ACTIVE, C.COMPLETED, client),
        (C.ACTIVE, C.CANCELLED, client), (C.ACTIVE, C.CANCELLED, free),
        (C.ACTIVE, C.DISPUTED, client), (C.ACTIVE, C.DISPUTED, free),
        (C.DISPUTED, C.ACTIVE, client), (C.DISPUTED, C.ACTIVE, free), (C.DISPUTED, C.ACTIVE, admin),
        (C.DISPUTED, C.COMPLETED, admin), (C.DISPUTED, C.CANCELLED, admin),
    }
    got = {(a, b, who) for a, b, who in itertools.product(C, C, (client, free, admin)) if allowed_contract(a, b, who)}
    assert got == expected


def test_milestone_table_on_a_running_contract():
    c, f = st.CLIENT, st.FREELANCER
    expected = {
        (M.PROPOSED, M.PENDING, c), (M.PROPOSED, M.PENDING, f), (M.PROPOSED, M.CANCELLED, c), (M.PROPOSED, M.CANCELLED, f),
        (M.PENDING, M.SUBMITTED, f), (M.PENDING, M.CANCELLED, f),
        (M.SUBMITTED, M.APPROVED, c), (M.SUBMITTED, M.REVISION_REQUESTED, c),
        (M.REVISION_REQUESTED, M.SUBMITTED, f), (M.REVISION_REQUESTED, M.CANCELLED, f),
        (M.APPROVED, M.PAID, c), (M.PAID, M.APPROVED, f),
    }
    got = {(a, b, who) for a, b, who in itertools.product(M, M, (c, f, st.ADMIN)) if allowed_milestone(C.ACTIVE, a, b, who)}
    assert got == expected


@pytest.mark.parametrize("contract", [C.DISPUTED, C.COMPLETED, C.CANCELLED])
def test_milestones_are_frozen_unless_active_except_payment_after_the_end(contract):
    got = {(a, b) for a, b, who in itertools.product(M, M, (st.CLIENT, st.FREELANCER)) if allowed_milestone(contract, a, b, who)}
    assert got == (set() if contract == C.DISPUTED else st.PAYMENT_STEPS)


# ------------------------------------------------------------------ over HTTP
class Job:
    """A hired contract and shortcuts to act on it."""

    def __init__(self, client, users, posting, contract_id):
        self.client, self.u, self.posting, self.id = client, users, posting, contract_id

    @classmethod
    async def hire(cls, client, clock, **extra):
        admin, u = await people(client, clock, client=0, free=0, outsider=1, **extra)
        p = await post(client, u["client"])
        prop = (await apply(client, u["free"], p)).json()
        r = await client.post(f"/proposals/{prop['id']}/accept", headers=u["client"]["headers"])
        assert r.status_code == 201, r.text
        job = cls(client, u, p, r.json()["id"])
        job.admin = admin
        return job

    async def view(self, who="client") -> dict:
        r = await self.client.get(f"/contracts/{self.id}", headers=self.u[who]["headers"])
        assert r.status_code == 200, r.text
        return r.json()

    async def act(self, who: str, path: str, **kw):
        headers = self.u[who]["headers"]
        if path.endswith("/pay"):
            headers = h.ik(headers)
        return await self.client.post(f"/contracts/{self.id}/{path}", headers=headers, **kw)

    async def ok(self, who: str, path: str, **kw) -> dict:
        r = await self.act(who, path, **kw)
        assert r.status_code in (200, 201), f"{who} {path}: {r.text}"
        return r.json()

    async def milestone(self, title="First draft", amount="500.00", by="client") -> str:
        w = await self.ok(by, "milestones", json={"title": title, "amount": amount})
        return next(m["id"] for m in reversed(w["milestone_list"]) if m["title"] == title)

    async def submit(self, mid: str, who="free", note="Here is the work", files=(("report.pdf", PDF),)):
        return await self.act(who, f"milestones/{mid}/submit", data={"note": note}, files=[("files", (n, d)) for n, d in files] or None)


def code(r) -> str:
    return r.json()["detail"]["code"]


def status_of(w: dict, mid: str) -> str:
    return next(m["status"] for m in w["milestone_list"] if m["id"] == mid)


async def test_full_job_lifecycle(client, totp_clock):
    job = await Job.hire(client, totp_clock)
    w = await job.view()
    assert (w["status"], w["my_role"], w["can_cancel"], w["can_close"]) == ("active", "client", True, False) and w["conversation_id"]

    mid = await job.milestone(by="free")
    assert code(await job.act("free", f"milestones/{mid}/accept")) == "cannot_accept_own_milestone"
    assert code(await job.submit(mid)) == "invalid_milestone_transition"  # not agreed yet
    await job.ok("client", f"milestones/{mid}/accept")

    assert (await job.submit(mid, who="client")).status_code == 403
    r = await job.submit(mid)
    assert r.status_code == 200, r.text
    assert r.json()["can_cancel"] is False  # work was handed in
    assert (await job.act("free", f"milestones/{mid}/approve")).status_code == 403
    await job.ok("client", f"milestones/{mid}/revision", json={"reason": "Please add the diagrams"})
    assert (await job.submit(mid, note="Added them", files=())).status_code == 200
    w = await job.ok("client", f"milestones/{mid}/approve")
    assert len(w["milestone_list"][0]["submissions"]) == 2

    assert code(await job.act("client", "close")) == "contract_not_closable"
    assert code(await job.act("client", f"milestones/{mid}/pay", json={"method": "bkash"})) == "trx_required"
    assert (await job.act("free", f"milestones/{mid}/pay", json={"method": "cash"})).status_code == 403
    w = await job.ok("client", f"milestones/{mid}/pay", json={"method": "bkash", "trx_id": "ab12cd34"})
    assert w["milestone_list"][0]["paid_trx_id"] == "AB12CD34" and w["paid_total"] == "0.00"
    # the freelancer disagrees, the client records it again, the freelancer confirms
    await job.ok("free", f"milestones/{mid}/payment-not-received", json={"reason": "Nothing arrived"})
    assert code(await job.act("client", f"milestones/{mid}/approve")) == "invalid_milestone_transition"
    await job.ok("client", f"milestones/{mid}/pay", json={"method": "cash"})
    assert (await job.act("client", f"milestones/{mid}/confirm-payment")).status_code == 403
    assert code(await job.act("client", "close")) == "contract_not_closable"  # not confirmed yet
    w = await job.ok("free", f"milestones/{mid}/confirm-payment")
    assert w["paid_total"] == "500.00"
    assert code(await job.act("free", f"milestones/{mid}/payment-not-received", json={"reason": "changed my mind"})) == "invalid_milestone_transition"

    assert (await job.act("free", "close")).status_code == 403
    w = await job.ok("client", "close")
    assert w["status"] == "completed" and w["closed_at"]
    assert (await client.get(f"/postings/{job.posting['id']}", headers=job.u["client"]["headers"])).json()["status"] == "completed"

    # mutual reviews, once each; only the two parties
    review = {"context": "contract", "context_id": job.id, "rating": 5, "comment": "Great"}
    for who in ("client", "free"):
        assert (await client.post("/reviews", headers=job.u[who]["headers"], json=review)).status_code == 201
        assert code(await client.post("/reviews", headers=job.u[who]["headers"], json=review)) == "already_reviewed"
    assert (await client.post("/reviews", headers=job.u["outsider"]["headers"], json=review)).status_code == 403
    assert [r["mine"] for r in (await job.view("free"))["reviews"]] == [False, True]
    async with SessionLocal() as db:
        by_id = {str(x.id): x for x in (await db.execute(select(User))).scalars()}
        assert by_id[job.u["free"]["id"]].rating_as_seller == 5 and by_id[job.u["client"]["id"]].rating_as_buyer == 5
        assert (await db.execute(select(LedgerTransaction))).first() is None  # the platform held no money

    actions = [e["action"] for e in w["events"]]
    assert actions == [
        "milestone_proposed", "milestone_accepted", "work_submitted", "revision_requested", "work_submitted", "work_approved",
        "payment_recorded", "payment_not_received", "payment_recorded", "payment_confirmed", "completed",
    ]
    messages = (await client.get(f"/conversations/{w['conversation_id']}/messages", headers=job.u["free"]["headers"])).json()
    assert [m["system_code"] for m in messages if m["is_system"]] == ["contract.started", *(f"contract.{a}" for a in actions)]


async def test_paying_twice_with_the_same_key_records_once(client, totp_clock):
    job = await Job.hire(client, totp_clock)
    mid = await job.milestone(by="free")
    await job.ok("client", f"milestones/{mid}/accept")
    await job.submit(mid)
    await job.ok("client", f"milestones/{mid}/approve")
    url = f"/contracts/{job.id}/milestones/{mid}/pay"
    assert code(await client.post(url, headers=job.u["client"]["headers"], json={"method": "cash"})) == "idempotency_key_required"
    headers = h.ik(job.u["client"]["headers"])
    first, again = [await client.post(url, headers=headers, json={"method": "cash"}) for _ in range(2)]
    assert first.status_code == again.status_code == 200 and again.headers["Idempotent-Replayed"] == "true"
    assert [e["action"] for e in (await job.view())["events"]].count("payment_recorded") == 1


async def test_every_contract_route_refuses_outsiders(client, totp_clock):
    job = await Job.hire(client, totp_clock)
    mid = await job.milestone()
    await job.ok("free", f"milestones/{mid}/accept")
    sub = (await job.submit(mid)).json()["milestone_list"][0]["submissions"][0]["id"]
    out = job.u["outsider"]["headers"]
    base = f"/contracts/{job.id}"
    assert (await client.get(base, headers=out)).status_code == 404
    assert (await client.get(f"{base}/submissions/{sub}/files/0", headers=out)).status_code == 404
    assert (await client.get(base)).status_code == 401
    calls = [
        ("milestones", {"json": {"title": "Sneaky", "amount": "1"}}),
        *[(f"milestones/{mid}/{a}", {}) for a in ("accept", "cancel", "approve", "confirm-payment")],
        (f"milestones/{mid}/submit", {"data": {"note": "x"}}),
        *[(f"milestones/{mid}/{a}", {"json": {"reason": "reason"}}) for a in ("revision", "payment-not-received")],
        (f"milestones/{mid}/pay", {"json": {"method": "cash"}}),
        ("close", {}), ("cancel", {"json": {"reason": "reason"}}), ("dispute", {"json": {"reason": "reason"}}), ("dispute/withdraw", {}),
    ]
    for path, kw in calls:
        r = await job.act("outsider", path, **kw)
        assert r.status_code == 404 and code(r) == "contract_not_found", f"{path}: {r.text}"
    # nor can a participant of one contract reach into another by mixing ids
    second_post = await post(client, job.u["client"], title="A third public task")
    second_prop = (await apply(client, job.u["free"], second_post)).json()
    second = (await client.post(f"/proposals/{second_prop['id']}/accept", headers=job.u["client"]["headers"])).json()["id"]
    assert (await client.post(f"/contracts/{second}/milestones/{mid}/approve", headers=job.u["client"]["headers"])).status_code == 404
    assert (await client.get(f"/contracts/{second}/submissions/{sub}/files/0", headers=job.u["client"]["headers"])).status_code == 404
    listed = lambda who: client.get("/contracts", headers=job.u[who]["headers"])  # noqa: E731
    assert {c["id"] for c in (await listed("free")).json()} == {job.id, second}
    assert not {job.id, second} & {c["id"] for c in (await listed("outsider")).json()}
    # approved work: nothing above changed it
    assert status_of(await job.view(), mid) == "submitted"


async def test_work_files_are_checked_and_downloaded_as_attachments(client, totp_clock, settings):
    job = await Job.hire(client, totp_clock)
    mid = await job.milestone()
    await job.ok("free", f"milestones/{mid}/accept")
    for name, data in (("page.html", b"<script>alert(1)</script>"), ("fake.pdf", b"MZ\x90\x00 not a pdf"), ("run.exe", b"MZ"), ("bin.txt", b"a\x00b"), ("empty.pdf", b""), ("noext", PDF)):
        r = await job.submit(mid, files=((name, data),))
        assert code(r) == "invalid_work_file", name
    assert code(await job.submit(mid, note="", files=())) == "empty_submission"
    assert code(await job.submit(mid, files=[("a.txt", b"a")] * 6)) == "too_many_files"
    settings(work_file_max_bytes=64)
    assert code(await job.submit(mid, files=(("big.txt", b"a" * 65),))) == "work_file_too_large"
    # one bad file rejects the whole submission
    assert code(await job.submit(mid, files=(("ok.txt", b"fine"), ("bad.html", b"x")))) == "invalid_work_file"
    assert status_of(await job.view(), mid) == "pending"

    r = await job.submit(mid, files=(("../../কাজ ‮fdp.pdf", PDF), ("notes.md", "বাংলা নোট".encode())))
    assert r.status_code == 200, r.text
    sub = r.json()["milestone_list"][0]["submissions"][0]
    assert [f["name"] for f in sub["files"]] == ["কাজ fdp.pdf", "notes.md"] and "key" not in str(sub)
    got = await client.get(f"/contracts/{job.id}/submissions/{sub['id']}/files/0", headers=job.u["client"]["headers"])
    assert got.content == PDF
    assert got.headers["content-type"] == "application/octet-stream"
    assert got.headers["content-disposition"].startswith("attachment;") and "no-store" in got.headers["cache-control"]
    assert (await client.get(f"/contracts/{job.id}/submissions/{sub['id']}/files/2", headers=job.u["client"]["headers"])).status_code == 404


async def test_cancel_before_any_work_ends_the_contract_and_the_post(client, totp_clock):
    job = await Job.hire(client, totp_clock)
    mid = await job.milestone()
    w = await job.ok("free", "cancel", json={"reason": "Cannot take this on"})
    assert w["status"] == "cancelled" and status_of(w, mid) == "cancelled"
    assert code(await job.act("client", "milestones", json={"title": "Too late", "amount": "5"})) == "contract_not_active"
    assert code(await job.act("client", "dispute", json={"reason": "reason"})) == "invalid_contract_transition"
    assert (await client.get(f"/postings/{job.posting['id']}", headers=job.u["client"]["headers"])).json()["status"] == "cancelled"
    assert code(await client.post("/reviews", headers=job.u["client"]["headers"], json={"context": "contract", "context_id": job.id, "rating": 1})) == "contract_not_completed"


async def test_dispute_freezes_work_until_withdrawn_or_resolved(client, totp_clock):
    job = await Job.hire(client, totp_clock)
    admin = job.admin["headers"]
    done = await job.milestone("Delivered part")
    later = await job.milestone("Later part")
    for mid in (done, later):
        await job.ok("free", f"milestones/{mid}/accept")
    await job.submit(done)
    assert code(await job.act("client", "cancel", json={"reason": "no longer needed"})) == "contract_has_work"
    assert (await client.get(f"/admin/contracts/{job.id}", headers=admin)).status_code == 404  # never disputed: private

    await job.ok("free", "dispute", json={"reason": "Client does not answer"})
    for r in (await job.act("client", f"milestones/{done}/approve"), await job.submit(later), await job.act("client", "close")):
        assert r.status_code in (400, 403), r.text
    assert (await job.act("client", "dispute/withdraw")).status_code == 403  # only whoever opened it
    w = await job.ok("free", "dispute/withdraw")
    assert w["status"] == "active"

    await job.ok("client", "dispute", json={"reason": "Work is not as agreed"})
    for who in ("client", "free"):
        assert (await client.get("/admin/contracts/disputed", headers=job.u[who]["headers"])).status_code == 403
        assert (await client.post(f"/admin/contracts/{job.id}/resolve", headers=job.u[who]["headers"], json={"outcome": "cancel", "note": "mine"})).status_code == 403
    assert [c["id"] for c in (await client.get("/admin/contracts/disputed", headers=admin)).json()] == [job.id]
    w = (await client.get(f"/admin/contracts/{job.id}", headers=admin)).json()
    assert w["my_role"] is None and w["conversation_id"] is None and w["dispute"]["reason"] == "Work is not as agreed"
    sub = w["milestone_list"][0]["submissions"][0]["id"]
    assert (await client.get(f"/admin/contracts/{job.id}/submissions/{sub}/files/0", headers=admin)).content == PDF
    r = await client.post(f"/admin/contracts/{job.id}/resolve", headers=admin, json={"outcome": "resume", "note": "Please talk"})
    assert r.json()["status"] == "active"
    assert code(await client.post(f"/admin/contracts/{job.id}/resolve", headers=admin, json={"outcome": "cancel", "note": "again"})) == "invalid_contract_transition"

    # approved work stays payable after the admin ends the contract
    await job.ok("client", f"milestones/{done}/approve")
    await job.ok("client", "dispute", json={"reason": "Second problem"})
    w = (await client.post(f"/admin/contracts/{job.id}/resolve", headers=admin, json={"outcome": "cancel", "note": "Ending it"})).json()
    assert w["status"] == "cancelled" and status_of(w, done) == "approved" and status_of(w, later) == "cancelled"
    await job.ok("client", f"milestones/{done}/pay", json={"method": "bank"})
    await job.ok("free", f"milestones/{done}/confirm-payment")
    async with SessionLocal() as db:
        actions = set((await db.execute(select(AuditLog.action))).scalars())
    assert {"admin.contract_view", "admin.contract_file_view", "admin.contract_resolve"} <= actions


async def test_admin_cannot_resolve_their_own_dispute(client, totp_clock):
    """Defence in depth: since Phase 19 an admin account cannot post or take jobs, so a party becoming an admin is
    simulated by changing the client's account type after the dispute."""
    import uuid

    from app.models.enums import AccountType

    _, u = await people(client, totp_clock, client=0, free=1)
    p = await post(client, u["client"])
    prop = (await apply(client, u["free"], p)).json()
    cid = (await client.post(f"/proposals/{prop['id']}/accept", headers=u["client"]["headers"])).json()["id"]
    await client.post(f"/contracts/{cid}/dispute", headers=u["free"]["headers"], json={"reason": "reason"})
    async with SessionLocal() as db:
        (await db.get(User, uuid.UUID(u["client"]["id"]))).account_type = AccountType.ADMIN
        await db.commit()
    r = await client.post(f"/admin/contracts/{cid}/resolve", headers=u["client"]["headers"], json={"outcome": "cancel", "note": "my own"})
    assert code(r) == "cannot_resolve_own_dispute"
