# Phase 9 — End-to-end tests on PostgreSQL, CI that blocks bad merges
**Model:** Sonnet 5.5
**Install first:** `webapp-testing` skill / Playwright MCP

## Role
QA automation engineer.

## Goal
Prove every pipeline with real browsers and a real PostgreSQL, automatically on each push.

## Technology
Playwright (TypeScript), pytest with a Postgres service container, GitHub Actions, docker-compose.

## Instructions
1. Run the backend test-suite against PostgreSQL in CI (matrix: sqlite for speed, postgres for truth). Fix any dialect differences.
2. Playwright specs (each creates its own users through the API, no demo data, TOTP via a helper using `otplib`):
   a. register + TOTP + backup codes + NID → admin approves → user active; rejected → closed → admin reopens.
   b. one Gmail/phone one account (dot/plus aliases rejected).
   c. seller lists a book → buyer orders with delivery → 2 couriers offer → buyer picks → pays TrxID → admin verifies → courier delivers → buyer confirms → admin pays courier. Assert every status in the timeline.
   d. pickup order: shop accepts → "ready" message → handover.
   e. job: private post visible only to invitee; hire; milestone; review.
   f. dispute → admin refund.
   g. language bn/en + dark/light persistence; role skin per console.
   h. role guards: user cannot open `/admin`, courier cannot see another courier's area data.
3. Visual regression for the four consoles (Playwright screenshots, tolerance set).
4. CI: lint, type-check, unit, e2e, `pip-audit`, `npm audit`, gitleaks, Docker image build, upload Playwright traces on failure. Require green before merge (branch protection).
5. Add a nightly job running the whole flow against a fresh docker-compose stack.

## Done when
CI is green on a PR; a deliberately broken transition makes it red (prove it once).
