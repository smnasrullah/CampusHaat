# Roadmap and open decisions

## Status
| Area | State |
|---|---|
| Backend API, DB schema + migration, security core, 46 tests | ✅ built, tested |
| Frontend (4 consoles, bn/en, dark/light, FX) | ✅ type-checks and builds; ⚠️ **never clicked through in a browser** |
| Docker, Makefile, CI workflow | ✅ written; ⚠️ CI never run on GitHub, Docker images never built here |
| Phase 3 identity hardening (email + SMS proof, recovery, sessions, Redis limits, CAPTCHA, key rotation) | ✅ built, 130 tests; the email-link + SMS proof was **replaced in Phase 14** (below); sessions, limits, CAPTCHA and key rotation stand |
| Phase 14 pluggable verification (ONE method proves identity: authenticator app on, Gmail code built but OFF; no SMS anywhere; recovery without SMS; email claim; admin method reset; migration 0011) | ✅ built 2026-11-30, backend and browser tests (`12-TESTING-AND-CI.md`); enabling Gmail codes is configuration only (`ENABLE-EMAIL-OTP.md`); ⚠️ Gmail codes never sent through a real SMTP relay; Bangla strings need a native reviewer |
| Phase 4 money (double-entry ledger, escrow option, commission, refunds, weekly payouts, idempotency, reconciliation + CSV) | ✅ built; 155 backend tests (incl. hypothesis property tests and 6 concurrency tests that run on PostgreSQL only; `make test-pg`); ledger reconciliation asserted after every test; migration 0006 checked up/down on PostgreSQL; ⚠️ new money screens type-check and build but were not clicked through in a browser |
| Phase 5 payment gateways (`PaymentProvider` interface; manual, bKash Tokenized Checkout, Nagad stub; signed SNS webhook; poll; refunds by API; payout CSV) | ✅ built against a fake bKash from the published samples; webhook forgery/replay tests; ⚠️ **not yet run against the bKash sandbox** (no credentials) and not clicked through in a browser; Nagad not integrated (no official spec) |
| Phase 6 chat, search, notifications (Redis pub/sub, presence, typing, unread, photos, block / report, order + contract chats; `pg_trgm` + full-text Bangla/English search; email + Web Push with outbox, digest and preferences) | ✅ built; two-worker docker-compose chat test and k6 load test pass (`11-LOAD-TEST.md`); typo tolerance and indexes tested on PostgreSQL; new screens driven once in headless Edge; ⚠️ **push not yet tried through a real browser push service**, notification emails not tried with real SMTP |
| Phase 7 jobs and scheduler (invitations by username / email, team projects, contract workspace, work files, payment record, disputes, saved searches, scheduler with daily backup) | ✅ built; one full lifecycle driven in headless Edge; scheduler run in the built image against PostgreSQL 16; ⚠️ Bangla strings need a native reviewer |
| Phase 8 UI polish (Phase 0 bugs, role skins, wishlist + cart, states, a11y, i18n check, performance, PWA) | ✅ built 2026-11-28; axe: no violations on 512 screen variants; Lighthouse mobile median 90 / 91 / 92 (Home / Browse / Listing, local build); screenshots in `phase-08-screenshots/`; ⚠️ not tried on real phones or with a screen reader; Bangla still needs a native reviewer |
| Phase 9 e2e and CI (Playwright flows a–h, visual regression of the four consoles, CI and nightly workflows) | ✅ written; run on this machine 2026-11-28: 12 flow tests pass against PostgreSQL and against a fresh compose stack, 16 screenshots match; backend on PostgreSQL 308 passed, 1 failed (the money property test below); ⚠️ **workflows never run on GitHub** (no repository yet), branch protection not set |
| Phase 10 security audit | ✅ done 2026-11-28: 24 findings (6 high, 12 medium, 6 low) fixed with regression tests (`SECURITY-AUDIT.md`); ⚠️ no independent penetration test; legal review open |
| Phase 15 guest browsing (guest-safe listing and job answers, gate and return-to flow, limited accounts, sitemap) | ✅ built, backend and browser tests (`k-guest-browsing`); screenshots in `phase-15-screenshots/`; ⚠️ nginx rules for `/sitemap.xml` and `/robots.txt` not tried on the compose stack; link previews of single products need server-side rendering (the tags are set by the app after load); Bangla needs a native reviewer |
| Phase 17 storefront UI, batch A (tokens, motion language, 20 primitives + `/dev/ui`, Arcade logo and icons, new header with scoped search and suggestions, mega-menu, mini-cart, account menu, phone tab bar and category sheet, footer) | ✅ built 2026-12-05 on `feat/storefront-ui`; unit 394 passed, browser 37 passed (new `m-storefront-shell`: axe 0 serious/critical, no sideways scroll at 360 px bn, reduced motion, CLS < 0.05); screenshots in `ui-screens/batch-a/`; first-load JS 217.3 kB gz (was 214.8). Lighthouse mobile (median of 5, this Windows machine, `n-lighthouse`), branch vs `main` measured back to back: Home 73 vs 67, Browse 78 vs 75, product 77 vs 76; CLS 0 vs 0.09; accessibility, best practices, SEO 100. ⚠️ **performance is under the 90 target on both**: FCP ≈ 3.1 s and LCP ≈ 3.5–3.8 s under simulated slow 4G; Phase 8's 90 / 91 / 92 do not reproduce with this method even on `main`. To be worked in batch D (Step 9: code splitting, font subsetting, prerendered first screen) and measured on the deployed site. Batches B (home, browse, product), C (cart, checkout, orders), D (jobs, chat, consoles, polish) to come. **Note (Phase 19-4):** the consoles part of batch D (shell, KPI cards, charts, tables, palette) was built in Phase 19-4; the rest of batch D (jobs, chat, polish, code splitting for the 90+ Lighthouse target) is still open |
| Phase 19-1 account types (one account per type: user / delivery / shop / admin; per-type uniqueness, sign-in, reset, recovery, lockout; NID only for delivery and shop; Join chooser, per-type sign-up / sign-in, onboarding tracker; migration 0012) | ✅ built 2026-12-05 on `feat/role-accounts` (branched from `feat/storefront-ui`); backend 650 passed + 1 known failure (the money property test, decision below, unchanged by this work), 29 skipped (Postgres-only); frontend unit 406 passed; browser flows 39 passed (5 skipped: screenshot and Lighthouse runs; the account-type screenshot run passed separately with `E2E_SHOTS`); migration 0012 up and down on SQLite (tests) and on the local PostgreSQL 16; screenshots in `phase-19-1-screenshots/` (13 screens × 390/768/1280 × bn/en × light/dark, no console errors, no sideways scroll). ⚠️ Bangla needs a native reviewer; the visual regression baselines (`e2e-visual`) were not re-recorded |
| Phase 19-4 dashboards (one console shell with collapsible sidebar, badges, breadcrumbs and Ctrl/⌘ K palette; overviews for student, shop, delivery and admin; NID split view with j / k / a / r; audit-log filters; sortable, paged tables with saved views; summary endpoints) | ✅ built 2026-12-06 on `feat/dashboards` (branched from `feat/footer-report`: 19-2 and 19-3 are **not merged into `main` yet**). Backend 745 passed, 29 skipped, 1 failed (the known money property test, unchanged from before this phase); 11 new in `test_dashboards.py`. Front end 491 passed (32 new); browser 46 passed, 1 failed (see below); 4 new in `r-dashboards` (axe 0 serious/critical on the student and admin overviews and the NID view, no sideways scroll at 360 px bn, 72 screenshots with no console errors). First-load JS 231.4 kB gz (budget 250); the chart library is a separate lazy chunk of 125.9 kB gz and the palette 17.6 kB gz, neither precached. Screenshots in `phase-19-4-screenshots/`. ⚠️ **Not yet seen with real traffic**: the numbers are checked against rows made by the tests, not a populated marketplace |
| Phase 19-6 documentation, config and final check (requirements table, README, `make doctor` checks `MESSAGE_MASTER_KEYS` and `FEEDBACK_FORM_URL`, final run) | ✅ 2026-12-06: `make lint build` exit 0; backend 747 passed / 29 skipped, frontend 499 passed, browser 56 passed / 2 failed (one test locator fixed, one Lighthouse performance 74 / 75 / 77, same as Phase 17 and under the 90 target); crypto tests 17 / 17; axe 0 serious / critical; evidence in `BUGFIX-LOG.md` |
| Phase 23-0 shared core (tour removed; one config-driven AppShell + "All features" drawer; notifications with a server target registry, read / open / delete, gone page, live counts; message status sending → sent → delivered → seen with times, `message.delivered` / `message.read`, typing and last-seen privacy both ways; quick messenger on the Messages icon; connection line and an ordered in-memory outbox; Settings with six tabs; migrations 0015, 0016) | ✅ built 2026-12-08 on `feat/core-shell`; `make lint test build` exit 0: backend 832 passed / 29 skipped, frontend 585 passed; browser: `s-sweep` (axe 0 serious / critical, no sideways scroll, every new route), `z-core-shell` 5 / 5, `p-messenger` offline queue 3 / 3 repeats; first-load JS 238.8 → 243.6 kB gz (budget 250); Lighthouse mobile (median of 5, same machine) Home 70, Browse 75, product 76, How-it-works 74 vs 71 / 72 / 73 / 75 before: no regression, accessibility / best practices / SEO 100, ⚠️ performance still under the 90 target as since Phase 17; screenshots in `phase-23-0-screenshots/` (4 screens × 390 / 768 / 1280 × bn / en × light / dark). Decisions: the offline outbox is memory only (unsent text never on disk, lost on reload); `POST /notifications/{id}/open` answers `{route: null}` for a gone target instead of 410 (no console error); the existing `POST /conversations/{id}/read {seq}` is the mark-range-read. ⚠️ Bangla needs a native reviewer |
| Everything else in Phases 11–12 | ⬜ for Claude Code (see `../prompts/`) |

## Order of work
0 bootstrap/verify → 1 data → 2 images → **3 identity hardening** → **4 money** → 5 bKash/Nagad → 6 chat/search → 7 jobs/scheduler → 8 UI polish → 9 e2e/CI → **10 security audit** → 11 deploy → 12 analytics. Do 3, 4 and 10 before any real user or NID is stored.

## Decisions only you can make
1. **Item payment**: decided 2026-11-27: **both, the buyer chooses per order**: `COD` (item price paid in cash to the seller or courier; the platform never holds it) or `ESCROW` (buyer pays item + delivery fee to the platform by bKash/Nagad TrxID; the platform pays the seller after release). ⚠️ Escrow means the platform holds customer money: confirm the legal/licence position (Bangladesh Bank / PSO rules) with the lawyer (item 12) before escrow is switched on for real users. Escrow can be turned off by config (`escrow_enabled`).
2. **Commission**: decided 2026-11-27: **on the delivery fee only**, `delivery_commission_percent` (Decimal, default 0) is taken from the courier fee into platform-revenue. No commission on item price.
3. **Refunds**: decided 2026-11-27: **depends on stage**. Before courier pickup, the buyer gets the full delivery fee (and escrowed item price) back and the courier gets nothing. After pickup, or when someone is at fault, the admin decides at approval who bears the fee (buyer, courier, seller or platform); full and partial refunds are allowed. Every refund needs admin approval.
4. **Payout**: decided 2026-11-27: **weekly batch**. Courier and seller earnings build up in the ledger as payable balances; once a week the admin pays each payee whose balance is at least `payout_minimum` (default ৳100, configurable). Balances under the minimum carry over.
5. **Payout release / buyer confirmation**: decided 2026-11-27: money becomes payable when the **buyer confirms receipt, or 72 h after DELIVERED with no open dispute** (`auto_complete_hours`, default 72: DELIVERED → COMPLETED releases the money). The scheduler runs `order_service.auto_complete_delivered` every 10 minutes. Replaces `payout_require_buyer_confirmation` (removed).
5b. **Payout method**: decided 2026-11-27: **one personal bKash or Nagad wallet number per payee**, Fernet-encrypted like other PII; changing it needs re-confirmation. The admin pays by hand and records the TrxID until the Phase 5 API integration.
6. **NID closure**: 7-day grace (`kyc_grace_days`). Is that right? Should a rejected user be allowed to resubmit once?
7. ~~**Ownership proof**: decided 2026-11-27: email link + SMS OTP, BulkSMSBD for SMS, Brevo for email.~~ **Superseded 2026-11-30** by decision 24: no SMS, no email link; one verification method.
8. ~~**Lost authenticator**: decided 2026-11-27: email + SMS + approved-NID match + **password**, admin approval, 24 h cool-off.~~ **Superseded 2026-11-30** by decision 25 (the SMS factor is gone). Still true: no self-service recovery before the NID is approved; one admin approves (a second approver later, once there are several admins).
9. **Who may sell**: students and teachers only? Can anyone with a verified NID but no university?
10. **Institution list**: which authority is final (UGC / DGHS / BMDC)? Include coaching centres, madrasas, polytechnics, nursing institutes?
    - Decided 2026-11-27: UGC (universities) and DGME (medical, dental) are the sources; see `backend/app/seed/data/SOURCES.md`. Still open from that update: BMDC cross-check (site refused automated access); confirm the Ad-din Momin rename and the 3 unlisted medical colleges; dental list dates from May 2024; Ministry of Education special/affiliated list not found; 133 Bangla names and the Dhaka thana names to review (`NAME_BN_REVIEW.md`); possible 50th Dhaka thana; only institutions whose address names an upazila/thana are attached below district level. Non-university institute types are still undecided.
11. **Prohibited items** list (pirated/photocopied books, exam leaks) and the reporting policy.
12. **Legal**: terms, privacy policy, handling of NID data, business registration, payment-provider terms. Get a lawyer.
13. **Hosting region** and budget (email, S3, VPS).
14. **Nagad API**: decided 2026-11-27: **deferred** until Nagad's official merchant integration document is in hand (their site refuses automated access and the spec is not public; unofficial copies are not used). Until then `PAYMENT_MODE_NAGAD` must stay `manual` (startup refuses `api`) and `NagadProvider` refuses every call.
15. **bKash IPN**: decided 2026-11-27: build it (SNS-signed webhook) in addition to redirect + poll. Needs bKash support to subscribe our URL and give the topic ARN (`BKASH_IPN_TOPIC_ARN`).
16. **Payouts by API**: bKash publishes no payout-to-personal-wallet (B2C) API; its "B2B Payout" is merchant-to-merchant only. Payouts stay admin-recorded, with `GET /admin/payouts/due.csv` for bulk sending. Ask bKash/Nagad about disbursement products once the merchant accounts exist; the CSV columns may need to match their bulk-upload template.

17. **Chat blocking** (chosen while building Phase 6, please confirm): a block stops direct, listing and posting chats both ways; in an order or contract chat both can still write until it ends. A courier sees order-chat messages only from their assignment on.
18. **Notification timing** (please confirm): unread messages → one push after 2 min (at most one per 15 min) and one email after 30 min (at most one per 6 h); all email and push switches start **on**; at most 20 notification emails per user per day. Several delivery offers on one order notify once until the buyer opens the notification.

19. **Contract money** (chosen while building Phase 7, please confirm): milestones are paid directly between client and freelancer; the platform records the client's claim and the freelancer's confirmation and posts **nothing to the ledger**. Holding milestone money (escrow) would need the same legal answer as decision 1, a commission rule, and payment / payout / refund flows.
20. **Contract rules** (please confirm): a milestone needs the other side's agreement; either side may cancel a contract only while no work was ever submitted; closing needs every milestone paid *and confirmed* (otherwise a dispute); there is no automatic approval if a client stays silent.
21. **Unpaid orders** are cancelled 24 h after a courier is chosen (`UNPAID_ORDER_HOURS`). Orders the seller never accepts, or that get no courier offer, still hold stock: decide whether they expire too.
22. **Invitations** grant visibility only on private posts; a university post stays inside the university.

23. **Gmail only?** (asked in the Phase 0 report, still open): the rule says "one Gmail + one phone = one account", but registration accepts any email domain.

24. **Verification methods**: decided 2026-11-30, replaces decision 7: ONE enabled method proves identity at sign-up, login, password reset and step-up. `VERIFICATION_METHODS=totp` by default; `email_otp` (Gmail code) is built and OFF until listed. **SMS is removed everywhere.** While Gmail codes are off, sign-up is by authenticator only and `email_verified_at` stays empty; once on, the real owner of an address reclaims it with an email claim (admin-reviewed, approval closes the squatter's account). Admin step-up stays authenticator-only. The phone is collected and uniqueness-checked but never verified.
25. **Recovery without SMS**: decided 2026-11-30, replaces decision 8: NID match + password + account open (+ the mailed link only while Gmail codes are on), admin approval, 24 h cool-off. With Gmail codes off the requester gets a recovery key in the response and the owner's inbox gets token-free warning mails.
26. **Notification email is optional**: decided 2026-11-30. Production may start without SMTP (`EMAIL_BACKEND=auto` resolves to `disabled`, with a start-up warning). Start-up fails only if `email_otp` is enabled and the SMTP settings are missing.
27. **Phone squatting (open, your decision)**: a TOTP sign-up does not prove the phone, so someone can register with another person's number and hold it; email has the claim flow, phones have nothing. Options: an admin "release phone" action after identity checks, a claim flow like email's with the NID as proof, a paid OTP provider later, or accept it. Until decided a victim must go to support.
28. **`identifier_in_use` at sign-up (open, accepted for now)**: finishing a sign-up with only an authenticator proof reveals whether the email or phone is already registered. Bounded by CAPTCHA and 10 an hour per IP on `/auth/register`; the previous justification ("both identifiers proven") no longer holds. Decide whether to keep accepting this long-term (`06-SECURITY.md`, `10-IDENTITY-THREAT-MODEL.md` T14).

### Phase 19 (decided 2026-12-05)
29. **Account types** (replaces the multi-role model and the workspace switcher): one `users` row = one account of exactly one `account_type`: `user` (student / teacher), `delivery`, `shop`, `admin`. Email and phone are unique per `(account_type, blind index)`: the same Gmail and phone may hold one account of each type, each with its own password, authenticator, backup codes, sessions, lockout and password reset. There is no "apply for delivery / shop" from a user account any more; each type has its own sign-up (`/register`, `/delivery/register`, `/shop/register`) and sign-in (`/login`, `/delivery/login`, `/shop/login`, `/admin/login`). Admin accounts are made only by an admin (or the bootstrap script). Gmail canonicalisation (dots, `+tag`, googlemail) stays. Migration 0012.
30. **NID by type**: `user` accounts verify with the authenticator only and are ACTIVE at once (no NID, no deadline). `delivery` and `shop` keep the full NID flow (7-day deadline, closed when it passes, admin can reopen) and then need the admin's approval of the account (`approval_status` on `delivery_profiles` / `shops`). One NID backs one account per type: the same person may back a delivery AND a shop account. Shop keeps the NID (decided: it handles customers' money and stock; trade licence optional).
31. **What each type may do** (chosen in the Phase 19-1 plan, approved): buy, cart, wishlist, jobs, proposals, contracts → `user`; create / edit listings → `user` or an approved `shop` (a shop's listings carry its `shop_id`); delivery endpoints → an approved `delivery` account (rules acknowledged before an offer, as before); admin API → `admin`. Order pages, wallet, messages, notifications and the account's own settings are open to every type (participation is checked per order). An `account_type_forbidden` answer names nothing about the person's other accounts.
32. **One signed-in account per browser** (approved): signing in to another account in the same browser ends the session the browser's refresh cookie belonged to; the answer carries `replaced_account_type` and the app says which account was signed out. Parallel sessions of several types in one browser were not built (more cookies, more ways to act as the wrong account).
33. **Recovery of a `user` account** (approved): it has no NID, so a lost authenticator with no backup code left is recovered with the password (+ the mailed link once Gmail codes are on), an admin's approval and the usual cool-off. Delivery and shop accounts keep the NID factor. Admins: reset by another admin. The admin "reset a user's methods" tool no longer requires an approved NID for `user` accounts (the admin checks them another way).
34. **Data migration 0012** (there is no production data): each account becomes its highest **approved** role (admin > delivery > shop > user). Accounts that held several approved roles, delivery/shop applications left on accounts that become `user` accounts, and CLOSED `user` accounts are **reported, never merged** (`python -m app.scripts.report_account_types`, also logged by the migration; ids only). `user` accounts in PENDING_KYC become ACTIVE.
35. **Messaging encryption (open, decided default)**: server-side encryption at rest + TLS in transit (built in 19-2: AES-256-GCM per message, one data key per conversation wrapped by `MESSAGE_MASTER_KEYS`, see `06-SECURITY.md` "Chat encryption"). End-to-end encryption is not built: it would stop admins from reading reported messages and support chats, removes the chat as evidence in order / contract disputes, makes multi-device history hard and loses history with a lost device. The schema keeps room for it (`messages.cipher`, `messages.key_version`, `conversation_keys.version`).
36. **Feedback link**: `FEEDBACK_FORM_URL` (default the owner's Google Form) in config, exposed by `/public/config`, shown as the words "Google Form". Built in 19-3 (`GET /public/config`, `components/AppFooter.tsx`); the setting must be `https://` or empty (empty hides the link).
38. **Messenger rules (Phase 19-2, approved 2026-12-06)**:
    - **Message requests** only for `direct` chats between strangers: 3 messages (no links, no photos) until accepted or answered, decline invisible to the requester, ask again after 30 days, 20 new requests a day. **Listing and posting chats are never requests** (the seller / poster invited contact by publishing); order, contract, support and admin-started chats neither.
    - **Edits keep the earlier text** (encrypted, `message_revisions`), shown to admins only on a report, so an edit cannot erase evidence of a scam.
    - **No admin view of order chats during disputes**: admins read only support chats and reported messages. Dispute parties report the relevant messages. (Supersedes the Phase 6 gap "dispute handling has no admin view of the order chat".)
    - **Fernet wraps the data keys** (AES-128-CBC + HMAC; fine for wrapping random keys). The `KeyWrapper` seam allows AES key wrap or a KMS later without touching messages.
    - **Messages are sent over HTTP, not the socket** (idempotent with `client_msg_id`): one auth, validation and rate-limit path; the socket carries events, typing and delivery receipts.
    - **Couriers** are findable and reachable only inside a running order they share, or by admins. Nobody starts a direct chat with an admin: the `support` chat (one per account) is the way in; admins answer as "CampusHaat Admin".
    - **Read receipts and online status** can be hidden; both are reciprocal (who hides theirs sees nobody else's).
    - **No server-side message search** (no blind word index: it leaks equality and frequency); the app searches loaded history.
    - **Deleted messages** are purged after 30 days (`CHAT_DELETED_RETENTION_DAYS`) unless an open report covers them. System messages are never purged.
37. **Trade-off of no NID for users (accepted)**: student / teacher accounts are no longer identity-checked. Rate limits, reports, blocking and admin suspension carry the weight; no new user rules were added (`06-SECURITY.md`). Per-account new-seller limits only if you ask.
39. **Report to admin (Phase 19-3, chosen in the plan, approved 2026-12-06; please confirm)**:
    - **A report is a ticket row plus an encrypted message in the account's one `support` chat** (migration 0014, `support_reports`: category, status, assignee, no text). Status is not kept on the conversation: one chat holds many topics, and a resolved bug must not hide a later payment problem.
    - **Not HTML-escaped on the way in** (the prompt asked for it): stored verbatim, control characters and bidi overrides dropped, shown only as text nodes. Escaping on input corrupts data and double-escapes on output.
    - **Status flow:** `open` → `in_progress` (an admin assigns it, or sends the first reply; the replier takes it if nobody has) → `resolved` (by hand; reopen allowed). A later reply does **not** reopen a resolved report; the Chats tab's "waiting" flag is the safety net. A new report always makes a new ticket.
    - **The queue list shows no text** (category, account, status, assignee, age): reading it means opening the chat, which is audited, so "admins never browse chats" still holds.
    - **Screenshot link:** optional, `https://` only, inside the encrypted message, shown as text (admins are not sent to it).
    - **Limits:** 5 reports an hour per account (`SUPPORT_REPORTS_PER_HOUR`), the same text once a day, 10 to 1500 characters.
    - **Quick replies** are fixed bn / en texts that fill the composer (no database, an admin edits before sending). Admin accounts get no Report button.
    - **Not built (say if you want any):** a "report resolved" notification (the sender is already notified of every admin reply); an assignee picker for handing a report to a named admin (today an admin can **Assign to me**, which also takes it over); an open-reports badge on the admin sidebar item; auto-reopen when the sender writes after a resolution; the sender seeing their report's status.

40. **Dashboards (Phase 19-4, chosen in the plan and approved 2026-12-06)**:
    - **Two libraries added, both loaded only when wanted:** `recharts` (own chunk, loaded when a chart nears the screen, kept out of the PWA precache) and `cmdk` (the palette, loaded on first Ctrl/⌘ K). Sparklines and the count-up are plain SVG and a small hook, so the shell stays under the 250 kB budget.
    - **The numbers come from four read-only summary endpoints** (`/dashboard/user|shop|delivery`, `/admin/dashboard`), scoped to the caller, no personal data (see `06-SECURITY.md`). "Bought" and "sold" are the gross item value (and fee for the buyer) of finished orders per month, not net of commission; "sales value" is the gross value of finished orders; "fees collected" is the delivery fee of verified payments (before refunds) against what was paid out to couriers.
    - **The student account keeps the storefront header** and gets the menu as a sidebar beside its pages (a tab bar on phones), because a student also shops; the shell with its own top bar is for delivery, shop and admin.
    - **Saved views are per browser** (`localStorage`), filter and sort only; shown on tables that have a search box. A server-side saved view would need a table and an owner check: say if you want it.
    - **The NID keys never approve on their own:** `a` asks, `r` only moves to the reason box.
    - **Low stock = 3 or fewer** (a constant in `services/dashboards.py`, shown on the card), not a per-shop setting.
41. **A seller who bears a refunded fee may leave the escrow short (Phase 19-5, decided 2026-12-06)**: when an admin refunds the buyer the delivery fee and charges it to the **seller**, the courier is still paid; the seller's payable goes negative (they owe the platform) and `platform_escrow` can sit below zero (smallest case: fee ৳0.01, no item value, refund paid, courier paid) until that debt is netted against the seller's next sale. This is the designed behaviour, not a leak. The property test `TestLedgerMachine` now says exactly that: escrow + what sellers owe must stay ≥ 0, and money paid out may exceed money in only by the platform's own expense plus what sellers owe. No money rule changed. Not built: a hard limit on how much a seller may owe, or chasing a seller who never sells again (say if you want either).

42. **Phase 20 choices (taken in the plan, 2026-12-07; please confirm)**:
    - **Imagery:** mostly original SVG; at most 4–6 licensed photos (Unsplash, Pexels, Pixabay), for the hero and banners only. **No photo is added yet**: the conversion script, `<Photo>`, the ledger (`docs/CREDITS.md`, `public/credits.json`) and the CI check exist, but picking and downloading photos needs your say (see below).
    - **404 page:** an unknown address now shows a page with a way back (it used to redirect home silently).
    - **`docs/BRAND.md`** was missing; it is written from the Phase 17 decision (logo concept B "Arcade"). Emails stay plain text (no logo): an HTML email with a hosted image is a later decision. The Google Form's own header image cannot be changed from the repository (instructions in `BRAND.md`).
    - **Lighthouse:** mobile performance was 73–78 before this phase (see Phase 17 above), not 90; the new animation is a separate chunk, so the first load grows only by small pieces (art, `useInView`, `Photo`). The target for this phase is "no worse than the baseline", measured in the verification. **Measured 2026-12-07** (`n-lighthouse`, median of 3, same machine, back to back; base = commit before the imagery and how-it-works work): Home 71 → 71, Browse 72 → 72, product 78 → 73, How-it-works 75 (new; LCP 4.3 s); CLS 0 on all; accessibility 100 / best practices 100 / SEO 100 (How-it-works 95 until the step title became an `h2` and the dots 24 px wide, fixed). A first run on a busy machine gave 48 / 56 / 53 and was discarded: re-measure on the deployed site. First-load JS 233.0 → 238.8 kB gz (budget 250); the rest of the rise from 217.3 kB came from the logo, cursor and feedback commits before this work. ⚠️ performance stays under the 90 target, as before this phase.
    - **Admin console** keeps the system cursor only (`data-cursor="system"`).
    - **Open:** which photos to use. Either hand over 4–6 files you are happy with (name the author and page), or approve a list of Unsplash / Pexels page addresses for the assistant to download.
43. **Admin console (Phase 23-4, decided 2026-12-09)**: design in `docs/superpowers/specs/2026-12-09-admin-console-design.md`.
    - **No second admin's approval yet.** The admin's own authenticator code is asked instead for: creating an admin, blocking / unblocking / reopening an admin account, and payouts that take one payee's last 24 hours to `ADMIN_PAYOUT_STEPUP_AMOUNT` (৳5,000) or more. A second approver can come once there are several admins.
    - **Strikes are recorded, nothing is automatic**: an upheld report or a takedown adds a strike that expires after 90 days; suspension stays an admin's decision.
    - **Appeals**: a blocked or closed account may send one appeal after its correct password and authenticator code, without a session (built in a later part of this phase).
    - Admin sessions: signed out after 15 idle minutes (the web app), signed in again after `ADMIN_SESSION_HOURS` (12), renewal refused when unused for `ACCESS_TOKEN_MINUTES` + `ADMIN_IDLE_MINUTES`; optional `ADMIN_IP_ALLOWLIST`; per-admin rate limits, tighter for exports and personal data.

## Known gaps / risks

- Phase 23-3 (shop account, 2026-12-08), left open:
  - Opus 5.5 reviewed the stock and concurrency code (`7af1115` and the later stock writers: CSV import, cancellation, bulk) on 2026-12-09: no defect found. Two choices kept on purpose: a stock edit sent without `expected_quantity`, or a CSV row with `stock_at_export` blank, sets the number as given (both screens always send it); a cancellation returns units to an item marked sold by hand without putting it back on sale, so it can show "sold" with stock.
  - **No shop staff accounts:** one login per shop, so stock history cannot tell people apart. Staff roles would need their own phase.
  - No listing moderation queue, so there is no "pending review" status; items are active, paused, sold out, deleted or removed by an admin.
  - The accept time is a warning only: nothing is rejected or cancelled by itself.
  - Imported items start paused and without photos; photos are added one item at a time.
  - Public shop pages are not in the sitemap, and the shop's logo column is still unused. `shops.rating` / `rating_count` are never written (the rating shown is the owner account's): drop the columns later.
  - Native Bangla review of the shop words (`frontend/src/i18n/shop.bn.json`).
  - **First-load JavaScript has 0.3 kB of room** (249.7 of 250 kB gz). Words that only lazy screens show now live in `src/i18n/later.*.json`; the next addition to the shell needs the same treatment or a larger split of `bn.json` (`errors` and `admin` are the largest groups).

- Phase 23-2 (delivery account, 2026-12-08), left open:
  - **Existing couriers start switched off.** Availability now takes effect, and the default is off: tell current couriers to switch on (Availability page) or they see no requests.
  - A **closed** courier or shop account has no in-app way to reach the admin: the sign-in screen gives the reason and points to Help, whose only channel is the optional feedback form. Decide on an appeal channel that needs no sign-in.
  - Accepted risks from `SECURITY-AUDIT-DELIVERY.md`: the handoff code is evidence, not a gate ("without a code" stays possible); service areas change without re-approval; a queued code or reason sits on the phone until sent; rotating `HMAC_KEY` changes running orders' codes; the new-request notice walks every approved courier per order (query by district when couriers grow).
  - The offline queue survives a reload, but after a reload without signal the job screen has no order data (nothing about the order is stored on the phone, by design).
  - No maps, GPS, voice calls or per-order payouts (out of scope); no stored pickup address (the courier asks the seller in the order chat).
  - Native Bangla review of the courier words (`frontend/src/i18n/courier.bn.json`, the new `notice.*` lines and templates).
  - First-load JavaScript is 249.4 of 250 kB: the next phase must make room (e.g. move `delivery.*` words into the courier bundle) before adding to the main bundle.
  - Lighthouse mobile performance was 70–76 before this phase (under the 90 target); this phase promises no regression only.

- Phase 19-5 (bug sweep), what is left (`docs/BUGFIX-LOG.md` has the 11 defects found and fixed, each with its test):
  - **Done from the 19-4 list:** the 360 px theme-menu spec (the public footer is one landmark now), the money property test (decision 41), the 29-minute backend run (now about 8 minutes), the missing admin stats label.
  - **Not reproducible, left as is:** the `a-signup` "rejected" test (10 of 10 runs passed), the user sub-navigation's active tab out of view (the bar scrolls it into view), disabled buttons in dark mode (axe serious / critical is 0 on every screen; disabled controls are exempt from WCAG contrast).
  - **Not built:** a per-account "new seller" limit (not asked), server-side saved views, a dedicated payments / payouts split screen, Phase 17's remaining batches, a cap on what a seller who bore a refunded fee may owe (decision 41).
  - **Sweep limits:** it opens every screen with real data for each account type and walks a delivery order and a pickup order to the end, but it does not press every button on every screen; the flow specs cover that, and what they do not cover is not proven. The visual baselines (`make e2e-visual`, 48 images) were last made in Phase 14, so they failed by design after the Phase 17 header and the 19-4 console shell. They were regenerated at the end of this phase, looked at one by one for the consoles and sign-in screens, and a second run passes 7 / 7.

- Sign-up errors (Phase 16, 5 December 2026), not done:
  - Bangla digits in phone and NID numbers are converted to ASCII since 5 December 2026. Rows written by older code keep
    the old blind index and are not repaired (the owner's database had none). Check any other database that held real data.
  - A compose stack built before a migration cannot restart after the database is migrated by newer code: rebuild it (`docker compose up -d --build`).
  - Field-level server errors and inline rules exist on the sign-up form only (login, KYC, listing and other forms show one message).
  - An abandoned sign-up's token stays usable until it expires or a newer one for the same details completes. Invalidating it at `/auth/register` would let anyone who knows both identifiers cancel another person's sign-up.
  - Dev only warns about an outdated database; `make api` does not migrate by itself (`make dev` does).

- Guest browsing (Phase 15), not built:
  - Link-preview crawlers that run no JavaScript see only the site-wide Open Graph tags; per-product previews need prerendering or an API-rendered page.
  - The sitemap is one file, capped at 45 000 products; split it before that.
  - A password reset in the middle of a gate loses `next`.
  - Decide whether posting chats should follow the stricter reading rule for unverified accounts (`06-SECURITY.md` known limit 16).

- Found during Phase 14, not fixed:
  - The user sub-navigation opens with the active tab out of view; disabled buttons have low contrast in dark mode.
  - The `a-signup` "rejected" browser test failed once in 6 runs (the admin users row did not show `pending_kyc` after Reopen) and was not reproduced: possibly an admin-list invalidation bug.

- Security follow-ups from Phase 10 (details: residual risks R-01 to R-16 in `SECURITY-AUDIT.md`):
  - Before real NID data: independent penetration test, legal review, encrypted NID volume and a retention rule.
  - Decide whether full names may show on public profiles, offers and order chats (R-02).
  - Password reset second factor, binding short-lived MFA tokens to the password, `HMAC_KEY` rotation (R-04 to R-06, R-08). Step-up for actions on admins: done in Phase 23-4 (decision 43).
  - Separate database role for the app, off-host audit logs, TLS / real client IP behind a front proxy, edge rate limits (R-09 to R-11). The web server sends HSTS since Phase 23-4.
  - Tests run on SQLite, where a savepoint taken before the first write of a transaction commits on release (the driver begins transactions lazily). A row added in `begin_nested()` there can survive the request's rollback; PostgreSQL is unaffected. SQLAlchemy's fix (explicit `BEGIN`) breaks `email_otp._own_transaction`'s SQLite path, so it was not applied; the admin payout route answers `step_up_required` before its idempotency row exists instead. Fix both together if more code meets it.
  - The first-load bundle is 255,976 of 256,000 bytes (gz) after Phase 23-4 part 1: the next change that adds to it must first move something into a lazy chunk.
  - Rate limits for chats and reports of unverified accounts, service-area check on offers, pinned dependencies and actions (R-12 to R-14).
- Verification-method follow-ups (Phase 14):
  - Drop the dead columns: `pending_registrations.email_token_hash / email_token_expires_at / email_verified_at / phone_verified_at` and `users.phone_verified_at` (kept so migration 0011 stays additive), and the dead settings `email_token_hours` and `email_per_address_per_day`.
  - `PayoutAccountIn.totp_code` carries the code of `verify_method` (authenticator or Gmail code); rename it to `code` together with the frontend.
  - Partial unique index so there is at most one open email claim per address (today enforced in code only; needs a migration).
  - Durable email outbox instead of in-process background tasks (a crash loses a code mail; the user presses resend).
  - Mailpit-backed `e2e-stack`: the `email-otp` Playwright project is not wired into the nightly compose run (`stack.mjs`); it reads the file outbox locally.
  - Check with real SMTP: send a Gmail code through the real relay and through the sender domain's SPF/DKIM; click through the two-card method chooser (Gmail on) at 360 px, dark and light. The new verification screenshots are at 390 px and the selectable two-card chooser is not in the visual set.
- Phase 9 follow-ups:
  - Create the GitHub repository, push, get a pull request green, then require the `ci-ok` check (`12-TESTING-AND-CI.md`).
  - Proof that the suite catches a broken transition (local run, 2026-11-28): `OUT_FOR_DELIVERY → DELIVERED` allowed only to ADMIN instead of COURIER → `c-delivery-order` and `f-dispute-refund` fail (403 `not_allowed_for_actor`), the other 10 pass; file restored. Repeat it once on a pull request.
  - Browsers: Chromium only. No Firefox / WebKit / real phones; screenshots cover only the four console home pages.
  - Not covered by browser tests: bKash API checkout, lost-authenticator recovery, chat sending, saved searches, push.
  - No Lighthouse budget in CI yet.
- Phase 8 follow-ups:
  - **A lawyer must review the policy texts** (`/terms`, `/privacy`, `/community`, `/refunds`, and the answers on `/help`) before real users: they are plain bn+en drafts that describe what the software does, and each policy page says it has not been reviewed (decision 12).
  - 121 active institutions still have no Bangla name (`NAME_BN_REVIEW.md`), so the Bangla UI shows them in English (Phase 0 bug T1).
  - Check on real devices: installing the app (Android, iOS home screen), the update offer, offline use, TalkBack / VoiceOver, and a native Bangla read-through (the Haiku review is machine review).
  - Lighthouse was measured on a local preview with tiny test photos; measure again on the deployed site (Phase 11) and add a budget to CI (not done in Phase 9). Home sits at the 90 line (runs 88–92).
  - `npm audit`: 4 moderate findings in the build-time `workbox-build` chain of `vite-plugin-pwa` (nothing shipped to the browser).
  - Wishlist and cart have no limits beyond 200 / 50 rows and no "back in stock" notice.
- Jobs and contracts follow-ups from Phase 7:
  - Backups stay in a volume on the same machine, unencrypted apart from PII columns, and cover the database only (not NID images, photos, work files or keys). Off-site encrypted copies and a restore drill: Phase 11.
  - Nobody is alerted when a scheduled job fails (only a log line) or when the scheduler stops.
  - Work files are not virus scanned; no total storage quota, retention period or orphan sweep (also listing / chat files).
  - Work uploads are read into memory (at most 5 × 10 MB per request).
  - A post whose only contract is cancelled ends as cancelled; there is no "reopen" or "edit post" screen.
  - Saved searches do not alert on new matches. Skill suggestions are counted from the newest 1000 public posts on each request.
  - Contract notices are in-app only (no email / push); invitations do have email / push.
  - Reviews are visible to the other side at once (not blind).
- Chat, search and notification follow-ups from Phase 6:
  - Try Web Push on real browsers (Chrome/Android, Firefox, Safari incl. installed-to-home-screen on iOS) with production VAPID keys; send one notification email of each kind through Brevo.
  - Native review of the new Bangla strings and notification texts; the Bangla search folding (`services/search_text.py`) too.
  - Dispute handling: admins read only reported messages (decision 38), not the whole order chat; workflow 8 relies on the parties reporting.
  - Chat attachments are photos only (no PDF); no orphan-file sweep; deleted messages are purged after 30 days, but kept messages have no retention period (legal, decision 12).
- Messenger follow-ups from Phase 19-2:
  - Operators: after migration 0013 run `VACUUM FULL messages;` once; photos sent before 0013 stay plaintext `.webp` files (development data only).
  - Back up `MESSAGE_MASTER_KEYS` apart from the database dumps (`06-SECURITY.md`); there is no KMS integration yet (the `KeyWrapper` seam is ready).
  - Live events pass through Redis in plain text for the moment of fan-out: use `rediss://` when Redis is on another host.
  - The app's offline queue lives in memory (unsent messages are lost when the tab closes): on purpose, so plaintext never lands in browser storage.
  - No server-side search in message text (decision 38); search covers history loaded on the device.
  - Account deletion on request: what happens to the other person's copy of a chat is undecided (chats become read-only today).
  - The in-process load check (`make load-ws`, SQLite) shows end-to-end p95 bound by the single SQLite writer when 50 chats send at the same instant; run `make load-test` (two workers, PostgreSQL, Redis) for the real number.
  - End-to-end encryption stays open (decision 35).
  - A "message" button on job posts / proposals (the API supports posting chats; there is no screen for it).
  - Redis fan-out uses one channel for all workers; switch to per-user channels when the worker count grows. Load-tested only to 100 sockets.
  - Search: no Bangla stemming (বই / বইগুলো match by substring or similarity only), no English ↔ Bangla transliteration; the typo threshold (`SEARCH_SIMILARITY_THRESHOLD`) needs tuning on real listings. Meilisearch if this stops being enough.
  - Alert admins when notification deliveries end up `failed`.
- Identity follow-ups from Phase 3:
  - Confirm the sender domain (SPF/DKIM) with the chosen SMTP provider (the BulkSMSBD item is void: no SMS).
  - Durable email outbox instead of in-process background tasks (see Phase 14 follow-ups).
  - Alert admins (not only a log line) when mail sending fails repeatedly.
  - Admin action "release phone" for a number recycled by the operator or held by a squatter; today it needs a manual DB fix (open decision 27).
  - Changing email or phone after sign-up (must repeat the proof).
  - `HMAC_KEY` rotation (recompute blind indexes and token hashes).
  - Second admin approval for recoveries, once there is more than one admin.
  - Configure app logging (the `campushaat.*` loggers currently inherit uvicorn's defaults, so INFO lines such as "dev email sent" are not shown).
  - Native review of the Bangla security emails in `backend/app/services/templates.py` (with the UI strings).
  - Click through the new sign-up / recovery / security / admin-recovery screens at 360 px, dark and light (Phase 8 / 9 e2e).
- Money follow-ups from Phase 4:
  - Escrow for **pickup** orders is not built (pickup is cash only); add a "pay before pickup" step if wanted.
  - A seller who bore a refunded fee can have a negative `seller_payable`; it is netted against later sales but never chased. Decide a collection rule.
  - The platform bearing a refund (`platform_expense`) can make `platform_escrow` negative if the wallets hold too little; top-ups are not modelled (no "owner capital" account yet).
  - One admin may propose and approve the same refund; require a second admin once there are several (same as recoveries).
  - Refunds are sent back only to the wallet the buyer paid from; there is no flow for a buyer who lost that number.
  - Payouts are still recorded after the admin sends money by hand (no provider payout API, decision 16). Refunds of bKash API payments are sent by API (Phase 5); manual payments are still refunded by hand.
- Payment-gateway follow-ups from Phase 5:
  - Run the bKash sandbox checklist (`06-SECURITY.md`) and `pytest -m sandbox` once credentials arrive; replace `tests/fixtures/bkash/responses.json` with real recordings.
  - Admin screen to resolve a payment parked as `mismatch` / `completed_after_failure` (today: audit log + DB; these mean someone must look at the bKash merchant panel).
  - The return page is behind sign-in: if the session expired while the buyer was on bKash, the login redirect drops `?paymentID=`; the poll or IPN settles the payment instead.
  - Nagad integration (decision 14).
  - Commission on item price is not supported (decision 2); revisit if escrow becomes the default.
  - Legal: escrow means holding customer money — confirm the licence position before switching it on for real users (decision 1).
- Listing follow-ups from Phase 23-1: there is no listing moderation queue, so no "pending review" status (its own phase if wanted); the admin takedown / restore API has no screen yet (Phase 23-4); photos of a deleted listing stay reachable by their unguessable URL for 30 days.
- Phase 23-1 security pass (`SECURITY-AUDIT-USER.md`): 7 findings fixed; residual risks listed there (listings of suspended sellers stay on show until Phase 23-4).
- Account follow-ups from Phase 23-1: **deleting an account is still a manual decision** (the user can only send a request): what must be kept, for how long, and what happens to the other person's chats and order history needs a policy and a lawyer. Profile photos show in one-to-one chats and to their owner only, and are not moderated.
- A file that fails to delete from storage is logged and left behind; there is no orphan sweep.
- Listing photos are not moderated.
- MinIO in `docker-compose.yml` is for development only (Chainguard builds, because upstream stopped publishing images; the server runs as root in its container). Pick a maintained S3 provider for production.
- Seed data = reference data only; there are no demo users/listings by design.
- Bangla strings were machine-assisted (reviewed by Claude Haiku in Phase 8); a native reviewer is still needed.
