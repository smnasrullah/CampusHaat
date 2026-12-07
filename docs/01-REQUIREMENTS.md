# Requirements traceability

| # | Requirement (from the brief) | Implemented in | Status |
|---|---|---|---|
| 1 | 4 account types: user, delivery, shop, admin. One account = one type; no role to choose at sign-up and no workspace switcher | `users.account_type` (migration 0012, `user_roles` dropped), `require_account_type`, Join chooser at `/join`, one console per type | ✅ |
| 2 | A `user` account is buyer and seller, job poster and taker at once | no separate "seller" account; same `users` row (shops and couriers are their own account types) | ✅ |
| 3 | New/used books and instruments | `listings.kind`, `condition`, categories (21 seeded); up to 6 photos per listing (`listing_images`) | ✅ |
| 4 | Jobs, tasks, private posts, projects | `postings.post_type` + `visibility` PUBLIC/UNIVERSITY/PRIVATE, proposals, contracts, milestones; invitations by username / email, team projects, contract workspace | ✅ |
| 5 | Everyone can message everyone (user, shop, delivery, admin), Messenger-style with replies, encrypted | `conversations/messages`, REST + WebSocket over Redis pub/sub; people search, message requests (accept / decline / block), replies, photos, order / contract / support chats; bodies, edit history and photos AES-256-GCM at rest with a per-conversation key wrapped by `MESSAGE_MASTER_KEYS` (`services/chat_keys.py`); TLS in transit; end-to-end encryption is an open decision (09, decision 35) | ✅ |
| 6 | Orders, ratings, reviews | order state machine, `reviews` | ✅ |
| 7 | Hire flow ≠ take flow | hire: invite, accept proposal → contract, review work, record payment, close; take: search, save searches, apply / edit / withdraw, deliver, confirm payment | ✅ |
| 8 | Signup with profession + university | `profiles.profession/institution_id` | ✅ |
| 9 | TOTP or Email OTP, no SMS | one enabled method proves identity at sign-up, login, password reset and step-up: pyotp TOTP (default) or Gmail code (`email_otp`, built, off until `VERIFICATION_METHODS` lists it: `ENABLE-EMAIL-OTP.md`); `/auth/register/*`, `/auth/login/verify`, `/auth/password/reset`, `/me/verification*`; SMS removed everywhere | ✅ |
| 10 | 1 Gmail + 1 phone = 1 account **per account type** (the same person may hold a user, a delivery and a shop account, each with its own password, authenticator, sessions and lockout) | HMAC blind indexes `email_idx`, `phone_idx`, unique together with `account_type` (`uq_users_type_email`, `uq_users_type_phone`); Gmail dot/plus canonicalisation; every lookup by identifier is scoped by type (`accounts.find_user`), so an account of another type answers like no account. Uniqueness only; ownership of the address / phone is not proven by the authenticator (email claim when Gmail OTP is on; none for phones: `06-SECURITY.md`) | ✅ |
| 11 | High security, everything hashed | argon2id, Fernet-encrypted PII, hashed tokens — see `06-SECURITY.md` | ✅ |
| 12 | Delivery partner applies with area (admin-only visible) | `delivery_profiles`; area fields only in admin endpoints | ✅ |
| 13 | Separate delivery UI + rules | `DeliveryLayout`, admin-published `delivery_rules`, must acknowledge before bidding | ✅ |
| 14 | Courier offers fee+time, buyer picks | `delivery_offers`, `/orders/{id}/offers/{oid}/select` | ✅ |
| 15 | Pickup orders go to shop/user who messages "ready" | pickup path SELLER_ACCEPTED → READY_FOR_PICKUP | ✅ |
| 16 | Buyer pays delivery fee to admin (bKash/Nagad TrxID), admin pays courier after delivery | `payments`, `payouts`, admin verify/pay | ✅ manual TrxID; bKash API checkout + refunds (Phase 5, sandbox run pending); Nagad API pending (no spec); payouts admin-recorded + CSV |
| 17 | Admin: orders, deliveries, reports | `/admin/*` | ✅ |
| 18 | **NID only for delivery and shop accounts** (the `user` type has no NID and is ACTIVE once verified); admin verifies the NID; not verified in time → account closed | `kyc_submissions` (unique per NID per account type), grace days, auto-close, reopen | ✅ (enforced on every authenticated request, and swept every 10 minutes by the scheduler) |
| 19 | Admin blocks accounts, creates admins | `/admin/users/{id}/block`, `/admin/admins` (TOTP re-auth) | ✅ |
| 20 | All BD universities + medical colleges; filter by university/area | 310 institutions (UGC / DGME), 8 divisions / 64 districts / 551 upazilas and Dhaka thanas | ⚠️ BMDC cross-check and part of the Bangla names open |
| 21 | Bangla/English, dark/light | i18next (bn default), ThemeProvider | ✅ |
| 22 | Separate UI/UX per account type, animations, cursor-reactive UI, professional dashboards | per-type skins, sign-up and sign-in pages, one console shell (collapsible sidebar, Ctrl/⌘ K palette) with an overview per type, CursorFX, TiltCard, Magnetic, Reveal; browser specs per type | ✅ |
| 23 | No demo data; create an admin | seed = reference data only; `create_admin` script | ✅ |
| 24 | Verify all pipelines | pytest, vitest, Playwright specs under the guard, CI workflow (`12-TESTING-AND-CI.md`) | ✅ |
| 25 | Best DB + backend | PostgreSQL + FastAPI/SQLAlchemy async (ADR-1/2) | ✅ |
| 26 | Feedback form and "Report to admin" at the bottom of every screen | footer on every layout shows the words "Google Form" (address from `FEEDBACK_FORM_URL` via `/public/config`, never printed) and a **Report to admin** button that opens a message box; reports reach the admins' support queue (`/support/reports`, `services/support_reports.py`) | ✅ |
| 27 | Credit on every screen: "Made by S. M. Nasrullah Hamim, Mst Tamanna Akter Hira" | `components/AppFooter.tsx`, i18n key in `en.json` and `bn.json` | ✅ |
| 28 | Zero known errors after a full sweep | console / network guard on every browser spec, sweep and flow specs per type; `BUGFIX-LOG.md` (each defect has a regression test) | ✅ |
