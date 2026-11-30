# CampusHaat — Overview

A marketplace + freelance platform for students and teachers of every Bangladeshi university and medical college.
**One account = buyer + seller + job poster + job taker.** Extra roles (delivery, shop) are applied for and approved by an admin. Admin accounts are created only by another admin (or `make admin` at bootstrap).

| Role | What they do | UI |
|---|---|---|
| user (student / teacher) | buy/sell new & used books and instruments, post/take jobs, tasks, private posts, projects, chat, review | `/app/*`, green skin |
| shop | sells in bulk, prepares pickup orders, messages "ready" | `/shop/*`, amber skin |
| delivery | applies with base + service areas (admin-only visibility), bids a fee + ETA per order, delivers | `/delivery/*`, blue skin, big touch targets |
| admin | KYC (NID) approval, role approval, payments/payouts, orders, reports, blocks, new admins, delivery rules, audit log | `/admin/*`, slate skin, dense tables |

## Read in this order
1. `01-REQUIREMENTS.md` – every requirement from the brief → where it is implemented
2. `02-ARCHITECTURE.md` – stack, decisions (ADRs)
3. `03-WORKFLOWS.md` – sign-up with one verification method, recovery, email claim, KYC, order, courier bidding, escrow, jobs, dispute (mermaid)
4. `04-FEATURES.md` – feature / sub-feature tree
5. `05-DATA-MODEL.md` – ER diagram
6. `06-SECURITY.md` – hash vs encrypt, auth, threat list
7. `07-UIUX.md` – design system, role skins, cursor effects
8. `08-FILE-STRUCTURE.md` – every file and why it exists
9. `09-ROADMAP-AND-OPEN-DECISIONS.md` – what is built, what Claude Code builds next, decisions only you can make
10. `../prompts/` – ready prompts for Claude Code (role, goal, tech, instructions, model)
11. `11-LOAD-TEST.md` – chat load test results
12. `12-TESTING-AND-CI.md` – test layers, browser suite, CI, branch protection

## Honest status
- **Built and verified:** backend (auth, TOTP, KYC gating, listings, orders + courier-offer + fee escrow + payout, jobs, chat REST+WS, reviews, reports, admin) – 45 automated tests pass; DB migration checked; frontend (all four consoles, bn/en, dark/light, cursor FX) – `tsc` + `vite build` pass.
- **Phase 7:** job invitations, team projects, the contract workspace (milestones, work files, payment record, disputes, reviews), saved searches and the scheduler. One whole job lifecycle was driven in headless Edge, with 360 px checks of the new screens in both languages and themes.
- **Phase 6:** chat across several API workers (Redis), Bangla/English typo-tolerant search, email + browser push notifications with per-user settings.
- **Browser checks:** only the Phase 6 screens (chat, browse, jobs, order chat, notification settings, reported message) were driven once in headless Edge. Since Phase 9 the main pipelines are driven in browsers by the Playwright suite (`12-TESTING-AND-CI.md` lists what it covers).
- **Payments:** manual TrxID (default) or bKash Tokenized Checkout API per `PAYMENT_MODE_BKASH` (Phase 5, not yet run against the real sandbox). **Not built:** Nagad API (spec not public). See roadmap.
