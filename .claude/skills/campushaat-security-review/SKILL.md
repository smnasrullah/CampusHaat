---
name: campushaat-security-review
description: Use to security-review a CampusHaat change - anything touching auth, routes, PII, NID images, uploads, payments, admin actions, logging or secrets.
---

# Security review checklist

Read `docs/06-SECURITY.md` first; it is the source of truth. Report each failure with file and line, and say which items did not apply.

## Access
- [ ] Every route has an explicit auth dependency (`CurrentUser` / `ActiveUser` / `AdminUser` / ...).
- [ ] Every `{id}` route checks ownership or membership, with a test for the outsider case.
- [ ] Creating an admin needs the creator's fresh TOTP.

## Data
- [ ] Passwords argon2id. Email, phone, NID, DOB and TOTP secret Fernet-encrypted, looked up by HMAC blind index.
- [ ] Refresh tokens and backup codes stored hashed; backup codes single-use.
- [ ] No PII, tokens, TrxIDs with phone numbers or NID data in logs or error responses.
- [ ] NID images: private storage, magic-byte validated, admin-only, `no-store`, every view audited.
- [ ] Admin actions and PII views written to `audit_logs`.
- [ ] Delivery partner area data visible to admins only.

## Sessions and abuse
- [ ] Access token 15 min, in memory only. Refresh cookie httpOnly + SameSite=Strict, rotated; reuse revokes the family.
- [ ] TOTP replay protection, lockout after 5 failures, generic errors (no account enumeration).
- [ ] Auth endpoints rate limited.
- [ ] One Gmail + one phone = one account still holds (canonicalised).

## Hygiene
- [ ] `.env` and `backend/storage/` not committed or packaged.
- [ ] No check weakened to make a test pass. New dependencies were approved.

## Verify
`cd backend && pytest -q && ruff check .` and show the output. If the change is a gap listed under "Known limits", say so.
