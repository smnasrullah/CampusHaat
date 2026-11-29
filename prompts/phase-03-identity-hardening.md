# Phase 3 — Prove email/phone ownership, recovery, session safety
**Model:** Opus 5.5 or Fable 5.2 — **use plan mode**

## Role
Application-security engineer designing account-takeover defences.

## Goal
Today TOTP proves "has an authenticator", not "owns this email/phone". Close that gap and add recovery, without breaking the rule *1 Gmail + 1 phone = 1 account*.

## Technology
FastAPI, SQLAlchemy, argon2, HMAC, an SMTP provider (Brevo/Resend/SES) and a Bangladeshi SMS gateway (e.g. SSL Wireless, BulkSMSBD, Alpha SMS — I will supply credentials), Redis for OTP/rate state.

## Instructions
1. Write a short design (threat model, flows, data model, failure cases) and wait for my approval.
2. Email verification: signed single-use link (hash stored, 24 h). Phone verification: 6-digit OTP via SMS (hash stored, 5 min, 5 attempts, resend cooldown, per-phone and per-IP limits to stop SMS-pumping cost attacks). Account cannot reach PENDING_KYC until both are verified. Uniqueness is enforced only on **verified** identifiers, and unverified registrations expire after 48 h so nobody can squat someone else's phone.
3. Lost authenticator: self-service via backup code (exists); else a "recovery request" = email + SMS OTP + NID number match + admin approval, then re-enrolment. Everything audited.
4. Session management: list active sessions/devices, revoke one/all; email notification on new-device login and on password/2FA change.
5. Move rate limiting to Redis (`rate_limit` backend interface), add CAPTCHA hook (Cloudflare Turnstile) on register/forgot/login after N failures.
6. Add a rotation script for `ENCRYPTION_KEY` (MultiFernet) and document the procedure.
7. Tests for every abuse case: OTP brute force, replay, resend flooding, squatting, enumeration (responses must be identical for known/unknown accounts).

## Done when
Threat-model doc committed; all abuse tests green; I can register end-to-end with a real phone/email in dev (sandbox gateway).
