# Phase 7 — Job contracts, milestones, scheduled tasks
**Model:** Sonnet 5.5

## Role
Full-stack engineer finishing the Upwork-like half of the product.

## Goal
Hire flow and take flow are complete: contracts with milestones, delivery of work, acceptance, payment record, reviews. Background jobs run reliably.

## Technology
FastAPI, SQLAlchemy, APScheduler or arq (Redis), React.

## Instructions
1. Contract workspace page: milestones (create/propose/accept), submit work (text + files), request revision, approve, mark paid (manual record, linked to Phase 4 ledger if done), dispute, close, mutual reviews.
2. Team projects: `team_size > 1` — accept several proposals; per-member milestones.
3. Private posts: invite by username/email lookup (never expose user IDs in the UI — replace the "User IDs" input I left in `NewPost`); invite notifications.
4. Take flow extras: saved searches, "invite to apply", proposal withdraw/edit, skills autocomplete.
5. Scheduler (separate process in docker-compose): `sweep_expired_kyc` (exists in `core/deps.py`), `auto_complete_delivered` (exists in `order_service.py`), expire unpaid orders, expire unverified registrations, daily DB backup trigger, notification digest.
6. Tests: job visibility matrix (public / same university / private invitee / outsider), contract state machine, scheduler functions are idempotent.

## Done when
A full job lifecycle runs in the browser; scheduler logs show each job running; tests green.
