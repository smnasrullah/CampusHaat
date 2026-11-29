# Phase 10 — Independent security audit and fixes
**Model:** Fable 5.2 or Opus 5.5 — **fresh session, plan mode, do not reuse the building context**
**Install first:** `superpowers` (code-review, verification-before-completion)

## Role
Hostile reviewer: you did not write this code and you are paid to break it.

## Goal
Find and fix vulnerabilities before real NID data is stored.

## Technology
OWASP ASVS L2 / API Security Top 10, bandit, semgrep, pip-audit, npm audit, ZAP baseline, sqlmap on a staging copy only.

## Instructions
1. Review `backend/app/core/*`, `api/routers/*`, `services/*` for: broken object-level auth (can user A read/modify user B's orders, offers, chats, KYC?), mass assignment, IDOR on every `{id}` route, role escalation, race conditions on stock/payments, TOTP replay/brute force, refresh-token family logic, JWT algorithm confusion, timing leaks, SSRF/path traversal in file serving, upload bypass, WebSocket auth and membership, rate-limit bypass via headers (`X-Forwarded-For` trust), PII in logs/errors, CSRF on cookie endpoints, CORS, security headers/CSP.
2. For each finding: severity, exploit steps, a failing test that reproduces it, the fix, the test now passing. Never "fix" by deleting the check.
3. Check the admin surface: can an admin be created without TOTP re-auth? can audit logs be altered? are NID views logged?
4. Check privacy: delivery partners' areas visible to admin only; couriers see only first names/areas needed; buyers never see seller phone unless the order requires it.
5. Produce `docs/SECURITY-AUDIT.md` with a findings table and residual risks; list what needs legal review (NID handling, data-protection law, bKash/Nagad terms).

## Done when
All critical/high fixed with regression tests; report committed; scanners clean or findings justified.
