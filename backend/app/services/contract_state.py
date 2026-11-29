"""Contract and milestone state machines -- pure logic, no DB. Every status change goes through here.

Milestone (only while the contract is ACTIVE, except the two payment steps):
 PROPOSED ─other side accepts→ PENDING ─freelancer submits→ SUBMITTED ─client approves→ APPROVED ─client records→ PAID
    │ either side                  │ freelancer gives up        │ client ⇅ freelancer resubmits      ▲               │
    ▼                              ▼                            ▼                                    └─ freelancer: ─┘
 CANCELLED ◄──────────────── CANCELLED ◄──────────────── REVISION_REQUESTED                           "not received"

Contract:
 ACTIVE ─client closes (everything paid and confirmed)→ COMPLETED
 ACTIVE ─either side, nothing delivered yet→ CANCELLED
 ACTIVE ─either side→ DISPUTED ─whoever opened it withdraws / admin resumes→ ACTIVE
                      DISPUTED ─admin→ COMPLETED | CANCELLED
"""
from app.core.errors import bad_request, forbidden
from app.models.enums import ContractStatus as C
from app.models.enums import MilestoneStatus as M

CLIENT, FREELANCER, ADMIN = "client", "freelancer", "admin"
_BOTH = {CLIENT, FREELANCER}

CONTRACT_TRANSITIONS: dict[tuple[C, C], set[str]] = {
    (C.ACTIVE, C.COMPLETED): {CLIENT},
    (C.ACTIVE, C.CANCELLED): _BOTH,
    (C.ACTIVE, C.DISPUTED): _BOTH,
    (C.DISPUTED, C.ACTIVE): {CLIENT, FREELANCER, ADMIN},  # the service allows a participant only for their own dispute
    (C.DISPUTED, C.COMPLETED): {ADMIN},
    (C.DISPUTED, C.CANCELLED): {ADMIN},
}

MILESTONE_TRANSITIONS: dict[tuple[M, M], set[str]] = {
    (M.PROPOSED, M.PENDING): _BOTH,  # the service requires the side that did NOT propose it
    (M.PROPOSED, M.CANCELLED): _BOTH,  # reject, or take back one's own proposal
    (M.PENDING, M.SUBMITTED): {FREELANCER},
    (M.PENDING, M.CANCELLED): {FREELANCER},
    (M.SUBMITTED, M.APPROVED): {CLIENT},
    (M.SUBMITTED, M.REVISION_REQUESTED): {CLIENT},
    (M.REVISION_REQUESTED, M.SUBMITTED): {FREELANCER},
    (M.REVISION_REQUESTED, M.CANCELLED): {FREELANCER},
    (M.APPROVED, M.PAID): {CLIENT},
    (M.PAID, M.APPROVED): {FREELANCER},  # payment not received (the service refuses once it was confirmed)
}

# approved work stays payable however the contract ended; everything else is frozen unless the contract is ACTIVE
PAYMENT_STEPS = {(M.APPROVED, M.PAID), (M.PAID, M.APPROVED)}
OPEN_MILESTONES = {M.PROPOSED, M.PENDING, M.SUBMITTED, M.REVISION_REQUESTED}
FINAL_CONTRACT = {C.COMPLETED, C.CANCELLED}


def check_contract(current: C, to: C, actor: str) -> None:
    allowed = CONTRACT_TRANSITIONS.get((current, to))
    if allowed is None:
        raise bad_request("invalid_contract_transition", f"{current.value} -> {to.value} is not allowed")
    if actor not in allowed:
        raise forbidden("not_allowed_for_actor", f"{actor} cannot do {current.value} -> {to.value}")


def check_milestone(contract: C, current: M, to: M, actor: str) -> None:
    allowed = MILESTONE_TRANSITIONS.get((current, to))
    if allowed is None:
        raise bad_request("invalid_milestone_transition", f"{current.value} -> {to.value} is not allowed")
    if actor not in allowed:
        raise forbidden("not_allowed_for_actor", f"{actor} cannot do {current.value} -> {to.value}")
    payable_after_end = (current, to) in PAYMENT_STEPS and contract in FINAL_CONTRACT
    if contract != C.ACTIVE and not payable_after_end:
        raise bad_request("contract_not_active")
