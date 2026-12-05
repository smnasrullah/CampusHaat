"""Contract workspace over HTTP. Rules, membership and side effects live in services/contracts.py; every change
answers with the fresh workspace."""
import uuid
from urllib.parse import quote

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse

from app.core.deps import DB, MemberUser, IdempotencyKey, audit
from app.models.enums import ContractStatus
from app.schemas.api import ContractSummaryOut, ContractWorkspaceOut, MilestoneIn, MilestonePayIn, NoteIn
from app.services import contracts
from app.services import idempotency as idem

router = APIRouter(prefix="/contracts", tags=["contracts"])


def download(item: dict, stream) -> StreamingResponse:
    """Always a download, never rendered: the bytes came from another user."""
    ascii_name = "".join(ch if ch.isascii() and ch not in '"\\' else "_" for ch in item["name"])
    return StreamingResponse(
        stream,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(item['name'])}",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


async def _view(db, contract, user) -> dict:
    await db.flush()
    return await contracts.workspace(db, contract, user)


@router.get("", response_model=list[ContractSummaryOut])
async def my_contracts(db: DB, user: MemberUser, status: ContractStatus | None = None):
    return await contracts.my_contracts(db, user, status)


@router.get("/{contract_id}", response_model=ContractWorkspaceOut)
async def get_contract(contract_id: uuid.UUID, db: DB, user: MemberUser):
    c, _ = await contracts.get_contract(db, contract_id, user)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones", response_model=ContractWorkspaceOut, status_code=201)
async def propose_milestone(contract_id: uuid.UUID, body: MilestoneIn, db: DB, user: MemberUser, request: Request):
    c = await contracts.propose_milestone(db, contract_id, user, body.title, body.description, body.amount, body.due_date)
    await audit(db, "contract.milestone_propose", user, "contract", c.id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones/{milestone_id}/accept", response_model=ContractWorkspaceOut)
async def accept_milestone(contract_id: uuid.UUID, milestone_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    c = await contracts.accept_milestone(db, contract_id, milestone_id, user)
    await audit(db, "contract.milestone_accept", user, "milestone", milestone_id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones/{milestone_id}/cancel", response_model=ContractWorkspaceOut)
async def cancel_milestone(contract_id: uuid.UUID, milestone_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    c = await contracts.cancel_milestone(db, contract_id, milestone_id, user)
    await audit(db, "contract.milestone_cancel", user, "milestone", milestone_id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones/{milestone_id}/submit", response_model=ContractWorkspaceOut)
async def submit_work(
    contract_id: uuid.UUID,
    milestone_id: uuid.UUID,
    db: DB,
    user: MemberUser,
    request: Request,
    note: str = Form(default="", max_length=5000),
    files: list[UploadFile] = File(default=[]),
):
    c = await contracts.submit_work(db, contract_id, milestone_id, user, note, files)
    await audit(db, "contract.work_submit", user, "milestone", milestone_id, request, files=len(files))
    return await _view(db, c, user)


@router.get("/{contract_id}/submissions/{submission_id}/files/{index}")
async def get_work_file(contract_id: uuid.UUID, submission_id: uuid.UUID, index: int, db: DB, user: MemberUser):
    c, _ = await contracts.get_contract(db, contract_id, user)
    return download(*await contracts.work_file(db, c, submission_id, index))


@router.post("/{contract_id}/milestones/{milestone_id}/revision", response_model=ContractWorkspaceOut)
async def request_revision(contract_id: uuid.UUID, milestone_id: uuid.UUID, body: NoteIn, db: DB, user: MemberUser, request: Request):
    c = await contracts.request_revision(db, contract_id, milestone_id, user, body.reason)
    await audit(db, "contract.revision_request", user, "milestone", milestone_id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones/{milestone_id}/approve", response_model=ContractWorkspaceOut)
async def approve_work(contract_id: uuid.UUID, milestone_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    c = await contracts.approve_work(db, contract_id, milestone_id, user)
    await audit(db, "contract.work_approve", user, "milestone", milestone_id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones/{milestone_id}/pay", response_model=ContractWorkspaceOut)
async def mark_paid(
    contract_id: uuid.UUID, milestone_id: uuid.UUID, body: MilestonePayIn, db: DB, user: MemberUser, request: Request, idempotency_key: IdempotencyKey = None
):
    rec = await idem.begin(db, user.id, f"milestone-pay:{milestone_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    c = await contracts.mark_paid(db, contract_id, milestone_id, user, body.method, body.trx_id)
    await audit(db, "contract.payment_record", user, "milestone", milestone_id, request, method=body.method.value)
    return idem.finish(rec, ContractWorkspaceOut.model_validate(await _view(db, c, user)))


@router.post("/{contract_id}/milestones/{milestone_id}/confirm-payment", response_model=ContractWorkspaceOut)
async def confirm_payment(contract_id: uuid.UUID, milestone_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    c = await contracts.confirm_payment(db, contract_id, milestone_id, user)
    await audit(db, "contract.payment_confirm", user, "milestone", milestone_id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/milestones/{milestone_id}/payment-not-received", response_model=ContractWorkspaceOut)
async def payment_not_received(contract_id: uuid.UUID, milestone_id: uuid.UUID, body: NoteIn, db: DB, user: MemberUser, request: Request):
    c = await contracts.payment_not_received(db, contract_id, milestone_id, user, body.reason)
    await audit(db, "contract.payment_not_received", user, "milestone", milestone_id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/close", response_model=ContractWorkspaceOut)
async def close_contract(contract_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    c = await contracts.close_contract(db, contract_id, user)
    await audit(db, "contract.close", user, "contract", c.id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/cancel", response_model=ContractWorkspaceOut)
async def cancel_contract(contract_id: uuid.UUID, body: NoteIn, db: DB, user: MemberUser, request: Request):
    c = await contracts.cancel_contract(db, contract_id, user, body.reason)
    await audit(db, "contract.cancel", user, "contract", c.id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/dispute", response_model=ContractWorkspaceOut)
async def open_dispute(contract_id: uuid.UUID, body: NoteIn, db: DB, user: MemberUser, request: Request):
    c = await contracts.open_dispute(db, contract_id, user, body.reason)
    await audit(db, "contract.dispute_open", user, "contract", c.id, request)
    return await _view(db, c, user)


@router.post("/{contract_id}/dispute/withdraw", response_model=ContractWorkspaceOut)
async def withdraw_dispute(contract_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    c = await contracts.withdraw_dispute(db, contract_id, user)
    await audit(db, "contract.dispute_withdraw", user, "contract", c.id, request)
    return await _view(db, c, user)
