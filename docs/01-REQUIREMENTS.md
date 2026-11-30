# Requirements traceability

| # | Requirement (from the brief) | Implemented in | Status |
|---|---|---|---|
| 1 | 4 roles: user, delivery, admin, shop | `user_roles` table, `require_role`, 4 layouts | ✅ |
| 2 | One account both buyer and seller, job poster and taker | no separate "seller" account; same `users` row | ✅ |
| 3 | New/used books and instruments | `listings.kind`, `condition`, categories (21 seeded); up to 6 photos per listing (`listing_images`) | ✅ |
| 4 | Jobs, tasks, private posts, projects | `postings.post_type` + `visibility` PUBLIC/UNIVERSITY/PRIVATE, proposals, contracts, milestones; invitations by username / email, team projects, contract workspace | ✅ |
| 5 | In-app chat | `conversations/messages`, REST + WebSocket over Redis pub/sub; order and contract chats, photos, block / report | ✅ |
| 6 | Orders, ratings, reviews | order state machine, `reviews` | ✅ |
| 7 | Hire flow ≠ take flow | hire: invite, accept proposal → contract, review work, record payment, close; take: search, save searches, apply / edit / withdraw, deliver, confirm payment | ✅ |
| 8 | Signup with profession + university | `profiles.profession/institution_id` | ✅ |
| 9 | TOTP or Email OTP, no SMS | one enabled method proves identity at sign-up, login, password reset and step-up: pyotp TOTP (default) or Gmail code (`email_otp`, built, off until `VERIFICATION_METHODS` lists it: `ENABLE-EMAIL-OTP.md`); `/auth/register/*`, `/auth/login/verify`, `/auth/password/reset`, `/me/verification*`; SMS removed everywhere | ✅ |
| 10 | 1 Gmail + 1 phone = 1 account | HMAC blind indexes `email_idx`, `phone_idx` (unique); Gmail dot/plus canonicalisation. Uniqueness only; ownership of the address / phone is not proven by the authenticator (email claim when Gmail OTP is on; none for phones: `06-SECURITY.md`) | ✅ |
| 11 | High security, everything hashed | argon2id, Fernet-encrypted PII, hashed tokens — see `06-SECURITY.md` | ✅ |
| 12 | Delivery partner applies with area (admin-only visible) | `delivery_profiles`; area fields only in admin endpoints | ✅ |
| 13 | Separate delivery UI + rules | `DeliveryLayout`, admin-published `delivery_rules`, must acknowledge before bidding | ✅ |
| 14 | Courier offers fee+time, buyer picks | `delivery_offers`, `/orders/{id}/offers/{oid}/select` | ✅ |
| 15 | Pickup orders go to shop/user who messages "ready" | pickup path SELLER_ACCEPTED → READY_FOR_PICKUP | ✅ |
| 16 | Buyer pays delivery fee to admin (bKash/Nagad TrxID), admin pays courier after delivery | `payments`, `payouts`, admin verify/pay | ✅ manual TrxID; bKash API checkout + refunds (Phase 5, sandbox run pending); Nagad API pending (no spec); payouts admin-recorded + CSV |
| 17 | Admin: orders, deliveries, reports | `/admin/*` | ✅ |
| 18 | Admin verifies NID of everyone; not verified → account closed | `kyc_submissions`, grace days, auto-close, reopen | ✅ (enforced on every authenticated request, and swept every 10 minutes by the scheduler) |
| 19 | Admin blocks accounts, creates admins | `/admin/users/{id}/block`, `/admin/admins` (TOTP re-auth) | ✅ |
| 20 | All BD universities + medical colleges; filter by university/area | 310 institutions (UGC / DGME), 8 divisions / 64 districts / 551 upazilas and Dhaka thanas | ⚠️ BMDC cross-check and part of the Bangla names open |
| 21 | Bangla/English, dark/light | i18next (bn default), ThemeProvider | ✅ |
| 22 | Separate UI/UX per role, animations, cursor-reactive UI | role skins, CursorFX, TiltCard, Magnetic, Reveal | ✅ build / ⚠️ not browser-tested |
| 23 | No demo data; create an admin | seed = reference data only; `create_admin` script | ✅ |
| 24 | Verify all pipelines | pytest (45), CI workflow, e2e planned | ⚠️ partial |
| 25 | Best DB + backend | PostgreSQL + FastAPI/SQLAlchemy async (ADR-1/2) | ✅ |
