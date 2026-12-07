# Phase 19-1 — Separate accounts per role, NID only for delivery/shop, role-based sign-up
**Model:** Opus 5.5 or Fable 5.2 — plan mode
**Prerequisite:** Phases 13–16 merged into main. Branch `feat/role-accounts`.
**Next:** 19-2 (messenger) next.
Do this in plan mode first; show the plan, wait for my OK, then build with tests first. Commit in small steps; do not touch parts that belong to other Phase 19 prompts.

## Shared context (same for all Phase 19 prompts)

### Role
You are a principal engineer + product designer taking over a working FastAPI/React marketplace (CampusHaat) and changing its account model, verification rules, messaging and dashboards without breaking its security guarantees.

## Goal (my requests, in my words, then the interpretation I want)
1. "Anyone can use the **same Gmail** to open a **delivery-man account AND a user account** separately, no problem." → Accounts are **separate per role**. Identity uniqueness becomes **per account type**, not global.
2. "User rules do **not** change. Delivery-man rules stay exactly as decided before." → Do not touch user business rules (listings, orders, jobs, reviews, reports). Delivery rules stay: admin-published rules that must be acknowledged before bidding, courier offers (fee + ETA), admin-only visibility of courier area data, fee paid to admin first, admin pays courier after delivery.
3. "**User does NOT verify with NID.**" → Remove NID/KYC for the `user` account type.
4. "**Delivery man MUST verify with NID.**" → Keep the full NID/KYC flow for `delivery`.
5. "There is **no option to choose a role** at sign-up. **Each role gets its own interface**." → Role chooser + separate registration/login/dashboard experience for **User, Delivery man, Shop** (Admin accounts are created only by an admin).
6. Feedback + report: add my Google Form link at the very bottom, shown as text "Google Form" (never the raw URL), plus a **"Report to admin"** button that opens a message box and delivers the message to admins.
7. "**Everyone can message everyone** — user, shop, admin, delivery man — with replies like Messenger; make the communication path stronger and **encrypted**."
8. "Make the dashboards much more **professional**."
9. Footer credit on every screen: **"Made by S. M. Nasrullah Hamim, Mst Tamanna Akter Hira"**.
10. "There are still some errors" → run a full bug sweep and fix everything you find.

## Decisions I am making now (record them in `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`; challenge any in your plan with a reason)
- **Account model:** one `users` row = one account of exactly one `account_type` ∈ {`user`, `delivery`, `shop`, `admin`}. Replace the multi-role `user_roles` approach: no workspace switcher, no "apply for delivery/shop" from a user account (these become registration paths). Uniqueness: `(email_idx, account_type)` and `(phone_idx, account_type)` unique; the same Gmail/phone may exist once per type. NID: unique per type among accounts that need NID (a person cannot register two *delivery* accounts with one NID). Gmail canonicalisation (dots, `+tag`, googlemail) stays.
- **Login is per type:** `/login` (user), `/delivery/login`, `/shop/login`, `/admin/login`. The same email + a different password/TOTP can exist for each type, so credentials, TOTP secrets, refresh tokens, lockout counters and password reset are **scoped by (email, account_type)**. A user-account login must never reveal that a delivery account exists with the same email (identical error messages).
- **Verification (Phase 14 stays):** Google Authenticator now, Gmail OTP plug-in later, no SMS. Every account type verifies with it.
- **Account status per type:** `user` → `PENDING_VERIFY` → `ACTIVE` immediately after verification (no KYC, no deadline). `delivery` → `PENDING_VERIFY` → `PENDING_KYC` → admin NID approval → `ACTIVE` → **plus** admin role approval (existing rule) and rules acknowledgement before bidding; NID not verified in time → `CLOSED` (existing behaviour, keep `sweep_expired_kyc`). `shop` → **NID required by default** (it handles customers' money/stock; trade licence optional). If you think shop should not need NID, say so in the plan — I will decide. `admin` → created by an admin only, TOTP re-auth, forced password change.
- **Trade-off to document in `docs/06-SECURITY.md`:** users are no longer identity-verified, so abuse controls must carry weight: keep rate limits, reports, blocking and admin suspend; add per-account new-seller limits only if I ask. Do not add new user rules beyond that.
- **Data migration:** there is no production data. Write a migration that gives every existing account an `account_type` from its primary role, removes the KYC requirement from `user` accounts (set ACTIVE), and **tells me** if any account had multiple roles (don't silently merge).
- **Messaging encryption:** default = **server-side encryption at rest + TLS in transit** (explained below). End-to-end encryption is *not* implemented now because it would block admin dispute handling, abuse reports and multi-device history; record it as an open decision with the trade-offs, and design the schema so E2EE can be added later.
- **Google Form URL** lives in config (`FEEDBACK_FORM_URL`, default `https://forms.gle/LjoZQFhrdVNw5hfCA`), exposed through `/public/config`, not hard-coded in components.


## Task — Account model, per-type auth, role-based sign-up (Opus/Fable)
1. Plan: ER changes, migration steps, auth flow changes, list of every endpoint/guard/test touched. Wait for my OK.
2. Backend: `account_type` enum on `users`; replace `user_roles`/role-approval logic with per-type status machines (keep `delivery_profiles` and `shops` tables, linked 1:1 to their account); update `RegisterIn` to include `account_type` (server rejects `admin`), per-type required fields (user: profession, university, batch/department; delivery: vehicle, base district, service districts, address; shop: shop name, address, district, optional trade licence); per-type blind-index uniqueness; per-type login, TOTP, backup codes, refresh families, password reset, lockout; `require_account_type(...)` dependency replacing `require_role`; update every router that used roles (`orders`, `admin`, `kyc`, `jobs`, `social`) — delivery endpoints only for `delivery` accounts, etc. A user account can still **order** and **sell** items (that is the user type); shop accounts sell in bulk and prepare pickup orders; couriers only deliver.
3. KYC: `/kyc` only for `delivery` and `shop`; `user` calling it → 403 `kyc_not_required`. Admin KYC queue lists only those types. Remove KYC banner/deadline UI for users.
4. Frontend: a **"Join CampusHaat" chooser** (`/join`) with three large animated cards — *User (student/teacher)*, *Delivery man*, *Shop* — each leading to its own registration route (`/register`, `/delivery/register`, `/shop/register`) with role-specific copy, fields, illustration and colour skin, and its own login route. Login pages cross-link ("Are you a delivery man? Log in here"). Remove the workspace switcher; header shows the account type badge. Role-specific post-signup flow: user → straight to dashboard; delivery → NID upload → "waiting for admin approval" screen with status tracker → rules acknowledgement; shop → NID (per decision) → approval.
5. Keep guest browsing (Phase 15), theme menu, bn/en.
6. Tests (write first): same Gmail+phone can create one `user` AND one `delivery` AND one `shop` account; a second `user` account with the same Gmail is rejected; credentials are not shared across types (password of one doesn't log into the other); lockout/TOTP replay scoped per type; error messages never reveal other types; user account becomes ACTIVE with no NID; delivery without NID cannot bid; delivery NID uniqueness per type; guards (user cannot call `/delivery/*`, courier cannot create listings); migration test; existing order/offer/payout pipeline tests updated and green.

## Verification (show evidence)
`make lint test build` output; new/updated tests listed with counts; Playwright screenshots at 390/768/1280 px in bn+en and light+dark for everything you changed; no console errors; update the relevant files in `docs/` (workflows, features, data model, security, UI/UX) and `CLAUDE.md` where rules changed.

## Done when
Every acceptance point of this task is demonstrated with evidence, no regression in existing tests, no demo data, and you list what is left for the next Phase 19 prompt.
