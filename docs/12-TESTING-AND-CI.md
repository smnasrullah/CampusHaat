# Testing and CI

## Layers
| Layer | What it proves | Command |
|---|---|---|
| Backend tests (SQLite) | rules, API, security; about 8 minutes (each test starts from a copy of one seeded database) | `make test` |
| Backend tests (PostgreSQL) | the same plus row locks, real concurrency, `pg_trgm` / full-text search | `make test-pg` |
| Frontend unit, types, i18n | pure logic, strict TypeScript, `en.json` = `bn.json` | `cd frontend && npm test`, `make lint` |
| Browser flows (Playwright) | each pipeline in real browsers against the real API and PostgreSQL; project `flows` as shipped (authenticator only), project `email-otp` with Gmail codes on | `make e2e` |
| Visual regression | the four consoles, light / dark, 1280 px / 360 px, Bangla; the verification screens, light / dark, 1280 px / 390 px, Bangla / English | `make e2e-visual` |
| Compose stack | the browser flows against the images as shipped (nginx, 2 API workers, Redis, notifier, scheduler) | `make e2e-stack` |
| Chat across workers | two API workers + Redis: messages, typing, presence, tickets, rate limits cross workers | `make chat-test` |
| Chat load | 100 sockets: k6 against two workers + PostgreSQL + Redis (`docs/11-LOAD-TEST.md`); a quick in-process version on SQLite (marker `load`, not in the normal run) | `make load-test`, `make load-ws` |

Chat encryption has its own unit tests (`tests/test_msgcrypto.py`: round trip, tampered ciphertext / nonce / tag, wrong associated data, rotation, production key checks) and migration test (`tests/test_migration_0013.py`); messenger permissions, requests, IDOR and audits are in `tests/test_messenger.py`.

`make install` installs the browser suite's packages and Chromium.

## The browser suite (`e2e/`)
| Spec | Pipeline |
|---|---|
| `a-signup-kyc` | register → method (authenticator) → code → backup codes → NID → admin approves → active (a backup code logs in once); rejected → closed → admin re-opens → NID again |
| `b-one-account` | dot / plus / `googlemail` aliases of a taken Gmail, and a taken phone written another way, cannot make a second account (refused at the proof; nothing is mailed) |
| `c-delivery-order` | list a book → order → two couriers offer → buyer picks → TrxID → admin verifies → delivered → confirmed → courier paid; the timeline is asserted after every step |
| `d-pickup-order` | shop accepts → "ready" message and notification → handover |
| `e-private-job` | private post visible to the invitee only → hire → milestone → payment record → close → both review |
| `f-dispute-refund` | dispute → admin proposes, approves and sends the refund; ledger reconciles |
| `g-language-theme` | Bangla by default; language and dark / light persist; each console has its own skin |
| `h-role-guards` | consoles and APIs closed to other roles; a courier sees only their own areas and the orders inside them |
| `i-home-theme` | university picker (list, search, required at sign-up); unreachable server + Retry; listings under their categories, chips and URL; theme menu by mouse, keyboard and on a 360 px phone |
| `j-verification-methods` | `flows`: the Gmail card is "coming soon" and every Gmail route is off; authenticator login without a picker. `email-otp` (tag `@email-otp`): sign-up by Gmail code (a resend kills the old code), login and password reset by Gmail, a taken Gmail gets "you already have an account" and no code, add the authenticator in the security settings, then remove Gmail |
| `k-guest-browsing` | a visitor browses by category and opens a product; job teasers and gate; private and university posts never appear; captured API answers hold only the whitelisted keys; Buy → log in → back with checkout open; sign up from a gate → NID → back, limited; `E2E_SHOTS=<folder>` saves the screenshots |
| `l-signup-errors` | empty form marks every field and focuses the first; leave at the QR step, start again (new key) and finish; a 500 shows its reference id, a lost connection offers Retry; `E2E_SHOTS=<folder>` saves the screenshots |
| `m-storefront-shell` | Phase 17 shell: axe (serious / critical) on Browse and the open mini-cart, en light 1280 and bn dark 390; no sideways scroll at 360 px in Bangla (member and guest, Home / Browse / product); reduced motion makes the mini-cart appear without its slide (animation 0 vs 320 ms); a guest's cart button asks to log in and comes back; `E2E_SHOTS=<folder>` saves Home, Browse, mini-cart and mega-menu or category sheet at 390 / 768 / 1280 / 1920, bn / en, light / dark |
| `n-lighthouse` | only with `E2E_LIGHTHOUSE=<folder>`: Lighthouse (fetched by `npx`, run on Playwright's Chromium) on Home, Browse and a product made through the API, 5 runs each, median kept; soft-fails under 90 in any category, CLS ≥ 0.05 or LCP ≥ 2.5 s; `summary.json` and every report go to the folder |
| `q-footer-report` | Phase 19-3: a guest sees "Google Form" as words (never the address) and the credit, and is asked to log in to report; a member reports from the footer, the admin finds it in Inbox → Reports (no text in the list), takes it, answers with a quick reply, resolves it, and the sender sees the answer from "CampusHaat Admin" plus a notification; at 390 px the footer ends above the bottom bar on the public, sign-in, member, delivery, shop and admin screens; `E2E_SHOTS=<folder>` saves the footer on each layout, the report box and the Inbox at 390 / 768 / 1280, bn / en, light / dark |
| `s-sweep` | Phase 19-5: every screen of every account type (a visitor, student, delivery, shop, admin: ~85 paths) at 390 px Bangla / light and 1280 px English / dark, plus one order walked step by step (placed → completed) and a pickup order, each screen opened by the people it belongs to. Per screen: no sideways scroll (the probe names the element that sticks out), no raw i18n key or `undefined` / `NaN` in text, tooltips or labels, no dead link, no broken picture, no control without a name, axe serious / critical = 0; the guard (below) adds console and network. `E2E_SHOTS=<folder>` saves every screen |
| `t-account-flows` | Phase 19-5: a shop signs up through the screens, sends its NID, the admin approves NID and account, the shop lists a first product; a session survives a reload and ends at sign-out; password reset with the authenticator resets only the account type asked for (same Gmail and phone as a student account); a university-only post is seen by that university and is "not found" for another |

### The guard (every spec)
`support/guard.ts` is attached to every browser context `actors` makes. It records what a person with the dev tools open would see: console errors, uncaught exceptions, failed requests and 4xx / 5xx answers to the **browser's own** requests (what a spec asks of the API through `actor.api` is not watched). The test fails at the end if anything is left after the allow-list; the message shows the API's error code (`[session_revoked]`). A spec that provokes a failure on purpose says so: `actors.allow(/^http 404 \S*\/postings\//, 'why')` (the reason is required). `E2E_GUARD=report` only writes `test-results/guard-report.jsonl` (everything in one run, to triage); `E2E_GUARD=off` disables it.

How it works:
- **No demo data.** Every spec creates its own people through the API (`support/fixtures.ts`), with unique values. Each worker's admin is made with `app.scripts.create_admin`, as on a real server.
- **Throwaway database only.** `E2E_DATABASE_URL` is required and its database name must end in `_e2e`. The API's environment is set in `scripts/stack-env.mjs`, which overrides everything in a developer's `.env` that could reach a real service.
- **Mail** uses the `console` backend; the specs read `storage/dev-outbox/` (`support/outbox.ts`: `emailOtp(to, mailCount(to))` waits for the next code and returns the newest). Mailpit is for people, not for the specs.
- **Two APIs.** Playwright starts the API and web server of `flows` (`VERIFICATION_METHODS=totp`, ports 8100 / 4173), then a second pair with `totp,email_otp` (8101 / 4174) on the same database and outbox for the `email-otp` project. `npm test` runs both projects; `npm run test:email-otp` only the second.
- **Authenticator codes** come from `otplib` (`support/totp.ts`), one time step per use, because the API refuses a replayed code.
- Rate limits are off. The Gmail-code limits are always on, so the run shortens the resend wait to 3 s and raises the per-hour send cap (every spec comes from 127.0.0.1); the per-address daily cap stays on.
- Selectors use the strings in `en.json` / `bn.json`, so rewording does not break specs.

Running part of it: `make e2e ARGS=c-delivery`. Do not run `npm run build` in `frontend/` while the suite runs: it serves `frontend/dist` and a rebuild swaps the files under it.

Bundle budget: `cd frontend && npm run build && npm run budget` prints the gzipped first-load JavaScript and fails above 250 kB. `w-server-down` (the API answers nothing: the full-page screen on Home, sign-in and sign-up, and Retry). Phase 20 specs: `v-brand-everywhere` (new logo and feedback link on every route of every layout at a desktop and a phone width, no request for an old logo file, the link opens the form in a new tab), `x-cursor-contrast` (the ring's outline, halo and dot reach 3:1 in light and dark, the faint hover tint not counted; `E2E_CURSOR_PATHS=/ E2E_SHOTS=dir` for a quick run with a contact sheet), `y-how-it-works` (each role and flow by scroll, buttons and keys, reduced-motion cards, Home section). Phase 23-0: `z-core-shell` (a notification click opens the order, highlights it and marks it read; the drawer's filter finds a Settings tab with Enter; the quick messenger replies from the Messages icon; read receipts off on Settings → Privacy hide them both ways; `E2E_SHOTS` = notifications, Privacy, quick messenger and the offline line at 390 / 768 / 1280, bn / en, light / dark), and in `p-messenger` the offline queue (`context.setOffline`: two messages written offline go exactly once each, in order, when the connection is back). Phase 23-1: `za-user-account` (a student signs up through the screens with no NID; the sell form's draft survives a reload; My listings pause + Undo, duplicate, mark sold, delete + Undo; the buyer cancels with a confirm and the seller finds it under Sales orders; a poster shortlists and declines and the applicant follows the notice to Proposals I sent; an admin takedown notice opens the listing with its reason; deactivate with password + code hides the listing and signing in brings it back; help, policies and the `?` shortcut sheet; `E2E_SHOTS` = 11 screens at 390 / 768 / 1280, bn / en, light / dark). Phase 23-2: `zb-delivery-account` (on a 390 px phone with a slow network: a courier signs up and sends the NID through the screens, is approved, the rules bar leads to the rules, a new courier starts switched off, the new-request notice opens the request, the offer form says what is missing, the pick-up notice opens the job, the address shows on demand, "On my way" tapped offline waits on the phone and is sent when the signal is back, a wrong handoff code is refused and the right one delivers, the address is gone after delivery, the job is in Earnings and History; `E2E_SHOTS` = 12 courier screens at 390 / 768 / 1280, bn / en, light / dark). Every courier is switched on by `actors.courier()`, and `api.deliver(orderId, code?)` sends the three steps with the buyer's code or a reason. Phase 23-3: `zc-shop-account` (a shop signs up and sends the NID through the screens and is approved; a CSV with a bad row writes nothing and the fixed file goes in; the items are put on sale together and a stock number is changed in place; a student's pickup order is accepted, marked ready and handed over with the buyer's code; history, stock history, insights and a CSV download agree; a visitor opens the public shop page; every shop page is opened at 390 px; `E2E_SHOTS` = 16 shop screens at 390 / 768 / 1280, bn / en, light / dark, taken only after loading has finished, plus a 360 and 1920 check). `cd frontend && npm run credits` fails for an image without a row in `public/credits.json` (CI `frontend` job, `make lint`). Brand files: `cd e2e && node scripts/make-icons.mjs` redraws the favicon, app icons and `og.png` from the Arcade mark.

After a failure: `npx playwright show-report` in `e2e/`, or `npx playwright show-trace <trace.zip>`.

Against a stack you started yourself, set `E2E_BASE_URL`, `E2E_OUTBOX` (its dev outbox folder) and `E2E_ADMIN_CMD` (a command that runs `create_admin` there). `scripts/stack.mjs` does this for compose. Use it on throwaway stacks only: the specs create accounts and publish delivery rules.

## Visual regression
Fonts render differently on each operating system, so only the browser runs inside the official Playwright Linux image (`scripts/visual-docker.mjs`); the same screenshots therefore work on Windows, macOS and CI. A plain `playwright test` skips these specs. Counts and lists are answered with fixed empty values in the browser, so a difference means the look changed. Tolerance: 1 % of pixels.

After an intended UI change: `make e2e-visual ARGS=--update-snapshots`, look at the changed images, commit them.

## CI (`.github/workflows/ci.yml`, every push and pull request)
- `backend` (matrix `sqlite`, `postgres`): ruff and `pip-audit` on SQLite; migrations up / check / down on PostgreSQL; the whole test-suite on both, with Redis.
- `frontend`: types, unit tests, i18n check, build, `npm audit` (high and above).
- `e2e` (matrix `flows`, `visual`): types, `npm audit`, the browser suite. Traces, screenshots and diffs are uploaded when it fails (14 days).
- `docker-images`: both images build.
- `chat-cluster`: chat across two API workers.
- `secrets-scan`: gitleaks over the history (`.gitleaks.toml` allows one test literal).
- `ci-ok`: succeeds only if all of the above did.

`nightly.yml` runs `scripts/stack.mjs` against a fresh compose stack every night (and on demand).

## Branch protection (set once on GitHub)
Repository → Settings → Rules → Rulesets → New branch ruleset: target the default branch; enable "Require a pull request before merging" and "Require status checks to pass" with the check **`ci-ok`** and "Require branches to be up to date". The check can be selected after CI has run once. Branch protection on a private repository needs a paid GitHub plan.

## Proof that the suite catches a broken transition
See the table in `09-ROADMAP-AND-OPEN-DECISIONS.md`, Phase 9.
