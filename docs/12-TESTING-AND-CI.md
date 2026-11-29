# Testing and CI

## Layers
| Layer | What it proves | Command |
|---|---|---|
| Backend tests (SQLite) | rules, API, security; fast | `make test` |
| Backend tests (PostgreSQL) | the same plus row locks, real concurrency, `pg_trgm` / full-text search | `make test-pg` |
| Frontend unit, types, i18n | pure logic, strict TypeScript, `en.json` = `bn.json` | `cd frontend && npm test`, `make lint` |
| Browser flows (Playwright) | each pipeline in real browsers against the real API and PostgreSQL | `make e2e` |
| Visual regression | the four consoles, light / dark, 1280 px / 360 px, Bangla | `make e2e-visual` |
| Compose stack | the browser flows against the images as shipped (nginx, 2 API workers, Redis, notifier, scheduler) | `make e2e-stack` |

`make install` installs the browser suite's packages and Chromium.

## The browser suite (`e2e/`)
| Spec | Pipeline |
|---|---|
| `a-signup-kyc` | register → email link + SMS code → authenticator → backup codes → NID → admin approves → active (a backup code logs in once); rejected → closed → admin re-opens → NID again |
| `b-one-account` | dot / plus / `googlemail` aliases get no sign-up link and share one daily mail cap; a taken phone written another way cannot make a second account |
| `c-delivery-order` | list a book → order → two couriers offer → buyer picks → TrxID → admin verifies → delivered → confirmed → courier paid; the timeline is asserted after every step |
| `d-pickup-order` | shop accepts → "ready" message and notification → handover |
| `e-private-job` | private post visible to the invitee only → hire → milestone → payment record → close → both review |
| `f-dispute-refund` | dispute → admin proposes, approves and sends the refund; ledger reconciles |
| `g-language-theme` | Bangla by default; language and dark / light persist; each console has its own skin |
| `h-role-guards` | consoles and APIs closed to other roles; a courier sees only their own areas and the orders inside them |
| `i-home-theme` | university picker (list, search, required at sign-up); unreachable server + Retry; listings under their categories, chips and URL; theme menu by mouse, keyboard and on a 360 px phone |

How it works:
- **No demo data.** Every spec creates its own people through the API (`support/fixtures.ts`), with unique values. Each worker's admin is made with `app.scripts.create_admin`, as on a real server.
- **Throwaway database only.** `E2E_DATABASE_URL` is required and its database name must end in `_e2e`. The API's environment is set in `scripts/stack-env.mjs`, which overrides everything in a developer's `.env` that could reach a real service.
- **Mail and SMS** use the `console` backends; the specs read `storage/dev-outbox/`.
- **Authenticator codes** come from `otplib` (`support/totp.ts`), one time step per use, because the API refuses a replayed code.
- Rate limits are off and the per-IP SMS cap is raised for the run. The per-address and per-phone caps stay on.
- Selectors use the strings in `en.json` / `bn.json`, so rewording does not break specs.

Running part of it: `make e2e ARGS=c-delivery`. After a failure: `npx playwright show-report` in `e2e/`, or `npx playwright show-trace <trace.zip>`.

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
