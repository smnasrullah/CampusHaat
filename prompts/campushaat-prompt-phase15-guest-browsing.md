# Phase 15 — Guests can browse; account needed for job details and for buying
**Model:** Sonnet 5.5 (backend access rules: review the diff carefully — it is a privacy boundary)
**Install first:** `frontend-design` skill, `webapp-testing` skill

## Role
You are a full-stack engineer who designs access control and conversion-friendly "teaser" UX. You treat every field returned to a guest as a data-exposure decision.

## Goal
People **without an account** can look around: see products, product detail, and the job board — but to read a job in full, apply, buy, chat or see contact/seller details they must sign up or log in. After logging in they return to exactly where they were. **Private posts stay private.**

## Interpreting my request (confirm in your plan; ask me only if you disagree)
- Products: guests can browse, search, filter (category, university, district, price, condition) and open product detail.
- Jobs: guests see only **PUBLIC** job/task/project **cards** (teaser). Full details need an account. `UNIVERSITY` and `PRIVATE` posts are **never** shown to guests (and PRIVATE only to invitees even after login).
- Buying/ordering, adding to cart/wishlist, messaging, applying, posting, selling, reviewing → login required.

## Current state (read first)
`frontend/src/pages/public/JobsPages.tsx` shows a `LoginGate` to guests and `backend/app/api/routers/jobs.py` requires auth for all postings. Listings are public already; checkout requires login. `frontend/src/App.tsx` has `RequireAuth`.

## Instructions
### Backend
1. **Guest-safe endpoints** (no auth dependency, strict response schemas — separate `*PublicOut` models, never reuse the full models):
   - `GET /api/v1/public/postings?…` → only `visibility=PUBLIC` and `status=open`; fields: `id`, `post_type`, `title`, `description_excerpt` (first ~140 chars, plain text), `skills` (max 6), `budget_min/max`, `institution_name`, `created_at`, `proposal_count` bucket ("0", "1–5", "5+"). **No** poster identity, contact info, attachments, full description, invited users, exact proposal list.
   - `GET /api/v1/public/postings/{id}` → the same teaser + `requires_login: true` (so the UI can show a gate); 404 for non-public posts (not 403, to avoid revealing existence).
   - Listings for guests: keep public, but verify the response never includes seller email/phone/NID/exact address, only seller display name (first name), university, district, rating. Add `GET /listings/{id}` guest schema if the current one leaks anything.
2. Existing authenticated posting endpoints keep their visibility matrix (PUBLIC / same-university / PRIVATE invitee) — add regression tests so guests can never reach them.
3. Rate-limit and cache guest endpoints (short `Cache-Control: public, max-age=30` on list endpoints, per-IP limit) and cap `page_size` at 24 and total depth (anti-scraping). No sequential-ID enumeration (UUIDs already).
4. Tests: guest sees only PUBLIC open posts; UNIVERSITY/PRIVATE/draft/closed are 404 for guests; response schema contains none of the forbidden fields (assert the exact key set); order/cart/message/proposal endpoints return 401 for guests; logged-in user sees full detail as before.

### Frontend
5. Routes: `/jobs` and `/jobs/:id` are public pages. Guests see teaser cards and, on detail, the teaser + a clear **gate card**: "Create a free account to read the full job and apply" with **Sign up** (primary) and **Log in** buttons, and a blurred/faded placeholder where the rest would be (no real hidden text in the DOM — do not blur real content; the server never sends it).
6. Product detail for guests: full product info and photos, but the **Buy / Add to cart / Message seller** buttons open a login prompt (modal or redirect) instead of failing. Show seller first name + rating only.
7. **Return-to flow:** every gate links to `/login?next=<current path>` / `/register?next=…`; after login (and after the sign-up verification + NID steps) the user returns to `next` and the intended action is resumed where possible (e.g. checkout modal reopens). Validate `next` is a same-origin relative path (open-redirect protection) — add a unit test.
8. Navbar for guests: Browse · Jobs · Universities · Log in · Sign up; no dead links. Remove the old `LoginGate` page for `/jobs`.
9. UX polish: guest banner (dismissible) "Join to buy, sell and take jobs"; skeleton loaders; empty states; SEO basics for public pages (`<title>`, meta description, Open Graph, sitemap listing public product pages — **never** job details or private data); bn/en strings in both JSON files; works at 360 px, dark + light, reduced motion.
10. Accounts that are not yet ACTIVE (pending verification/NID) are "logged in but limited": they may browse and read job details but cannot buy/apply until active — show an explanatory banner with a link to finish verification/NID.

## Security & privacy checklist (must pass before you say done)
- Guest JSON responses contain only whitelisted fields (tests assert exact keys).
- No PII (email, phone, NID, address) and no internal IDs of users in guest responses.
- Non-public posts return 404 to guests.
- `next` redirect cannot leave the site.
- Guest endpoints are rate-limited and cached; no stack traces; CORS unchanged.

## Verification (show evidence)
`make lint test build`; Playwright: (1) logged-out visitor browses products by category and opens a product; (2) opens `/jobs`, sees teasers, opens one, sees gate; (3) clicks Buy → login prompt → logs in → returns to the product/checkout; (4) a PRIVATE and a UNIVERSITY post (created by the test's own users) never appear for the guest, and direct URL gives 404; (5) network tab capture proves the guest response has no forbidden fields. Screenshots 390/1280 px, bn/en, light/dark. Update `docs/04-FEATURES.md`, `docs/03-WORKFLOWS.md` (guest → gate → login → return) and `docs/06-SECURITY.md`.

## Done when
All checks above pass with evidence, and the privacy checklist is ticked item by item in your final message.
