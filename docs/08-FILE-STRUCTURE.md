# File structure

Generated from the repo; one-line purpose per area.
```
backend/Dockerfile
backend/alembic.ini
backend/alembic/env.py
backend/alembic/script.py.mako
backend/alembic/versions/0001_initial_schema.py
backend/app/__init__.py
backend/app/api/__init__.py
backend/app/api/routers/__init__.py
backend/app/api/routers/admin.py
backend/app/api/routers/auth.py
backend/app/api/routers/jobs.py
backend/app/api/routers/kyc.py
backend/app/api/routers/listings.py
backend/app/api/routers/media.py
backend/app/api/routers/orders.py
backend/app/api/routers/reference.py
backend/app/api/routers/social.py
backend/app/core/__init__.py
backend/app/core/config.py
backend/app/core/db.py
backend/app/core/deps.py
backend/app/core/errors.py
backend/app/core/images.py
backend/app/core/captcha.py
backend/app/core/kv.py
backend/app/core/messaging.py
backend/app/core/net.py
backend/app/core/ratelimit.py
backend/app/core/security.py
backend/app/core/storage.py
backend/app/main.py
backend/app/models/__init__.py
backend/app/models/base.py
backend/app/models/catalog.py
backend/app/models/enums.py
backend/app/models/geo.py
backend/app/models/identity.py
backend/app/models/job.py
backend/app/models/order.py
backend/app/models/social.py
backend/app/models/user.py
backend/app/schemas/__init__.py
backend/app/schemas/api.py
backend/app/scripts/__init__.py
backend/app/scripts/create_admin.py
backend/app/scripts/gen_secrets.py
backend/app/scripts/rotate_encryption_key.py
backend/app/seed/__init__.py
backend/app/seed/build_data.py
backend/app/seed/data/areas.json
backend/app/seed/data/categories.json
backend/app/seed/data/institutions.json
backend/app/seed/data/SOURCES.md
backend/app/seed/data/DIFF-REPORT.md
backend/app/seed/data/NAME_BN_REVIEW.md
backend/app/seed/sources/upazilas.tsv
backend/app/seed/sources/dhaka_thanas.tsv
backend/app/seed/sources/names_bn.tsv
backend/app/seed/sources/websites.tsv
backend/alembic/versions/0002_institution_website.py
backend/alembic/versions/0003_reconcile_institutions.py
backend/alembic/versions/0004_listing_images.py
backend/alembic/versions/0005_identity_hardening.py
backend/app/services/accounts.py
backend/app/services/geo.py
backend/app/services/listing_images.py
backend/app/services/signin.py
backend/app/services/verification/__init__.py
backend/app/services/verification/base.py
backend/app/services/verification/registry.py
backend/app/services/verification/totp.py
backend/app/services/verification/email_otp.py
backend/app/services/verification/enrolment.py
backend/app/services/verification/claims.py
backend/app/services/recovery.py
backend/app/services/registration.py
backend/app/services/templates.py
backend/app/services/totp_reenrol.py
backend/tests/test_reference_data.py
backend/tests/legacy_institution_slugs.txt
backend/app/seed/seed.py
backend/app/services/__init__.py
backend/app/services/common.py
backend/app/services/order_service.py
backend/app/services/order_state.py
backend/pyproject.toml
backend/pytest.ini
backend/requirements.txt
backend/tests/__init__.py
backend/tests/conftest.py
backend/tests/helpers.py
backend/tests/test_auth_flow.py
backend/tests/test_captcha_enumeration.py
backend/tests/test_catalog_jobs.py
backend/tests/test_key_rotation.py
backend/tests/test_kv_ratelimit.py
backend/tests/test_order_flow.py
backend/tests/test_order_state.py
backend/tests/test_email_otp.py
backend/tests/test_email_claim.py
backend/tests/test_admin_verification.py
backend/tests/test_me_verification.py
backend/tests/test_verification_config.py
backend/tests/test_verification_login_reset.py
backend/tests/test_verification_registry.py
backend/tests/test_migration_0011.py
backend/tests/test_recovery.py
backend/tests/test_registration.py
backend/tests/test_security.py
backend/tests/test_sessions.py
frontend/Dockerfile
frontend/index.html
frontend/nginx.conf
frontend/package.json
frontend/postcss.config.js
frontend/public/favicon.svg
frontend/src/App.tsx
frontend/src/components/Captcha.tsx
frontend/src/components/fx/CursorFX.tsx
frontend/src/components/fx/Motion.tsx
frontend/src/components/shared.tsx
frontend/src/components/images.tsx
frontend/src/components/ui/index.tsx
frontend/src/i18n/bn.json
frontend/src/i18n/en.json
frontend/src/i18n/index.ts
frontend/src/index.css
frontend/src/layouts/index.tsx
frontend/src/lib/api.ts
frontend/src/lib/hooks.ts
frontend/src/lib/session.ts
frontend/src/main.tsx
frontend/src/pages/admin/AdminPages.tsx
frontend/src/pages/auth/AuthPages.tsx
frontend/src/pages/auth/RecoveryPages.tsx
frontend/src/pages/delivery/DeliveryPages.tsx
frontend/src/pages/public/JobsPages.tsx
frontend/src/pages/public/PublicPages.tsx
frontend/src/pages/shop/ShopPages.tsx
frontend/src/pages/user/OrderPages.tsx
frontend/src/pages/user/SecurityPage.tsx
frontend/src/pages/user/UserPages.tsx
frontend/src/store/auth.ts
frontend/src/theme/ThemeProvider.tsx
frontend/tailwind.config.js
frontend/tsconfig.json
frontend/vite.config.ts
backend/.dockerignore
backend/alembic/versions/0008_chat_search_notifications.py
backend/app/api/routers/chat.py
backend/app/api/routers/notifications.py
backend/app/api/routers/realtime.py
backend/app/core/events.py
backend/app/core/realtime.py
backend/app/core/webpush.py
backend/app/models/notification.py
backend/app/models/search.py
backend/app/scripts/deliver_notifications.py
backend/app/scripts/reindex_search.py
backend/app/services/chat.py
backend/app/services/notifications.py
backend/app/services/postings.py
backend/app/services/search.py
backend/app/services/search_text.py
backend/cluster/__init__.py
backend/cluster/load_users.py
backend/cluster/seed.py
backend/cluster/test_chat_cluster.py
backend/tests/test_chat.py
backend/tests/test_notifications.py
backend/tests/test_realtime.py
backend/tests/test_search.py
docker-compose.chattest.yml
frontend/.dockerignore
frontend/public/push-sw.js
frontend/src/components/PrivateImage.tsx
frontend/src/lib/chatCache.ts
frontend/src/lib/push.ts
frontend/src/lib/realtime.test.ts
frontend/src/lib/realtime.tsx
frontend/src/lib/socket.ts
frontend/src/pages/user/MessagesPage.tsx
frontend/src/pages/user/NotificationSettingsPage.tsx
infra/loadtest/chat.js
infra/loadtest/nginx.conf
backend/alembic/versions/0009_contracts_invites.py
backend/app/api/routers/contracts.py
backend/app/core/files.py
backend/app/scripts/scheduler.py
backend/app/services/backup.py
backend/app/services/contract_state.py
backend/app/services/contracts.py
backend/app/services/jobs.py
backend/app/services/scheduled.py
backend/tests/test_contracts.py
backend/tests/test_job_features.py
backend/tests/test_jobs_concurrency.py
backend/tests/test_scheduler.py
frontend/src/components/contracts.tsx
frontend/src/components/jobs.tsx
frontend/src/pages/user/ContractPages.tsx
.github/workflows/ci.yml
.github/workflows/nightly.yml
.gitleaks.toml
docker-compose.e2e.yml
e2e/playwright.config.ts
e2e/scripts/   (API and web servers for a run, compose stack, visual runner)
e2e/support/   (people, API client, authenticator codes, outbox, selectors)
e2e/tests/     (flow specs a-h)
e2e/visual/    (console screenshots and their baselines)
```

| Path | Purpose |
|---|---|
| `backend/app/core/` | config, security primitives (argon2, MultiFernet, HMAC, JWT, TOTP), DB session, error codes, rate limiter, auth dependencies, `kv.py` (Redis / memory store), `net.py` (client IP behind trusted proxies), `messaging.py` (email backends: smtp, console, memory, disabled), `captcha.py` (Turnstile), `images.py` (upload checks, re-encoding), `storage.py` (local / S3, public and private), `realtime.py` (WebSocket hub, Redis pub/sub, presence), `events.py` (publish after commit), `webpush.py` |
| `backend/app/models/` | SQLAlchemy tables (users/KYC, identity: pending sign-ups/sessions/devices/recovery, geo, catalog, orders, jobs, social, notification outbox, search columns) |
| `backend/app/services/` | `order_state.py` (pure transition table), `order_service.py` (place/offer/select/release), money: `money_rules.py` (pure commission, settlement split and ledger lines), `ledger.py` (the only writer of ledger rows, balances), `payments.py` (manual channel: submit/verify/reject), `gateway_payments.py` (API channel: checkout, return, bKash IPN, poll), `payment_providers/` (`PaymentProvider` interface; `manual`, `bkash`, `nagad` stub, `sns` signature check), `refunds.py`, `payouts.py` (wallet, weekly batch), `reconciliation.py` (report + CSV), `idempotency.py` (Idempotency-Key, TrxID registry), `money_view.py`, `common.py` (PII helpers, `notify`), `chat.py` (chat rules), `notifications.py` (preferences, push subscriptions, digest, delivery), `search.py` + `search_text.py` (filters, ranking, Bangla/English normaliser), `postings.py` (visibility), `jobs.py` (invitations, proposals, hiring, saved searches), `contract_state.py` (pure contract + milestone tables), `contracts.py` (workspace), `scheduled.py` (timed jobs), `backup.py` (pg_dump), `saved_items.py` (wishlist, cart), `listing_images.py` (photo limit, ordering, file cleanup), `registration.py` (sign-up), `signin.py` (login, password reset with any method), `verification/` (`VerificationMethod` interface, `registry.py`, `totp.py`, `email_otp.py`, `enrolment.py` for the security settings, `claims.py` for email claims and admin resets), `recovery.py`, `totp_reenrol.py`, `accounts.py` (sessions, devices, lockout), `templates.py` (security email and notification texts) |
| `backend/app/api/routers/` | HTTP only: auth, kyc+applications, listings, saved (wishlist + cart), orders+delivery, jobs, contracts, social (reviews, reports), chat, realtime (WebSocket), notifications, admin, reference, media (public listing photos) |
| `frontend/src/components/ui/` | `Field`, `Modal`, `QueryState`, `DataTable`, buttons and badges |
| `frontend/src/lib/` | API client, sockets, push, wishlist/cart (`saved*.ts`), effects preference, toasts, admin shortcuts; tests sit beside the files |
| `frontend/scripts/check-i18n.mjs` | fails on a missing or unused-but-referenced translation key, backend codes included (`npm run i18n`) |
| `backend/app/seed/` | real reference data: areas, institutions, categories (+ builder script and sources) |
| `scripts/dev.mjs`, `scripts/need-docker.mjs` | `make dev` (API + web together) and the "Docker is not running" check before it; symptoms and fixes: `docs/TROUBLESHOOTING.md` |
| `frontend/src/lib/serverStatus.ts`, `components/ServerDown.tsx` | the "Cannot reach the server" screen: shown only after a separate ping also fails |
| `backend/app/scripts/` | `create_admin`, `gen_secrets`, `rotate_encryption_key`, `poll_gateway_payments`, `deliver_notifications`, `reindex_search`, `scheduler` |
| `backend/tests/` | tests: security, state machine, auth, identity abuse cases (OTP, squatting, enumeration, recovery, sessions, CAPTCHA, key rotation), orders, money, gateways, chat, realtime, notifications, search, catalog/jobs, contracts, scheduler |
| `backend/cluster/` | two-worker chat test and load-test users, for `docker-compose.chattest.yml` only |
| `frontend/src/pages/<role>/` | one folder per console |
| `frontend/src/components/fx/` | cursor and motion effects |
| `frontend/src/i18n/` | `bn.json`, `en.json` (keys must exist in both) |
| `docs/`, `prompts/`, `infra/` | documentation (`BRAND.md` logo rules, `CREDITS.md` image ledger), Claude Code prompt pack, deployment notes |
| `frontend/src/features/howItWorks/`, `features/tour/`, `components/art/` | the animated story (`flows.json`, scenes, storyboard), the guided tour, original SVG illustrations |
| `frontend/public/credits.json`, `frontend/public/images/`, `scripts/make-images.py` | photo ledger, the served photos (AVIF/WebP), the converter |
