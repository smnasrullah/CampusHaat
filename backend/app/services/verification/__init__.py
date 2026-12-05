"""Pluggable account verification. Any ONE enabled method proves identity (sign-up, login, reset, step-up).

- base.py      Purpose, Subject, the VerificationMethod protocol, backup codes
- totp.py      authenticator app (today's pyotp logic, unchanged)
- email_otp.py six-digit codes mailed to the account's address (built, OFF until VERIFICATION_METHODS lists it)
- registry.py  which methods exist / are on / a user enrolled; the `require_method` route dependency
- enrolment.py security settings: overview, add / remove a method, backup codes, first-method setup

Routers call the registry, never pyotp or the email_otps table directly. See docs/06-SECURITY.md.
"""
