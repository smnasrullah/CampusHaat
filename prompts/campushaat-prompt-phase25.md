# Phase 25 — Fix "product images are not visible" end to end, then make the whole website fast
**Model:** Sonnet 5.5 for diagnosis + fixes; switch to Opus 5.5 once for the storage/CSP security review (step 5). Plan mode first. Branch `fix/images-and-speed`.
**Skills:** `superpowers` (systematic-debugging, verification-before-completion), `webapp-testing`, `vercel:vercel-cli` / `vercel:cdn-caching` if available.

## Role
Senior full-stack + performance engineer. You do not guess: you reproduce on the **hosted** site, read network/server evidence, name the root cause, fix it, add a regression test, then measure speed before/after.

## Environment (facts)
Frontend: Vercel (`https://campushaat.vercel.app`, branch main). Backend: Render Web Service, Docker, **free plan** (`https://campushaat-api.onrender.com`). DB: Supabase Postgres via pooler. Redis: Upstash. Object storage: S3-compatible (S3_* env vars are set on Render — find out which provider: AWS S3, Cloudflare R2, Supabase Storage, Backblaze, MinIO). Never print secret values.

## Problem
1. **Product images are not visible** anywhere (cards, product page, My listings, cart, order items) on the hosted site.
2. Any other image problem (avatars, category/hero images, NID images in admin, chat attachments, logos/favicons, OG image) must be found and fixed too.
3. After that the whole website must feel **fast** (first load, navigation, search, images).

## Hypotheses to test (verify each with evidence; several may be true)
**Storage / URLs**
- Storage backend fell back to **LocalStorage on Render's ephemeral disk** (files vanish on redeploy/sleep) because S3 settings are not read, wrong env names, or bucket/region/endpoint wrong; uploads fail silently or save a key that does not exist.
- Bucket is **private** but the frontend uses a plain public URL; or pre-signed URLs **expire** (cached in React Query / stored in DB), or are signed for the wrong host/region (R2/Supabase need the account/project endpoint and path-style addressing), clock skew.
- `public base URL` / CDN setting missing → URLs point to `localhost`, `http://`, the internal Render host, or a relative path that resolves against the Vercel domain (404).
- Images served by an **API endpoint that requires the Authorization header** or a SameSite=Strict cookie: `<img src>` cannot send a Bearer token, and cross-site cookies are blocked (Vercel ↔ Render) → 401/403.
- Bucket **CORS** missing (only matters for fetch/canvas, not plain `<img>`, but breaks blob fetches, zoom/gallery, cropping, upload with presigned PUT: check `OPTIONS` and `Access-Control-Allow-Origin` for `https://campushaat.vercel.app`).
- Upload pipeline: Pillow/`libwebp`/`libjpeg` missing in the Docker image → re-encode/thumbnail fails; thumbnail key (`thumb_key`) null so cards render nothing; wrong `Content-Type` (`application/octet-stream`) or `Content-Disposition: attachment`; magic-byte validation rejecting valid files; request body-size limit on Render/Vercel/nginx (413); upload timeout on the sleeping free instance.
- DB rows exist but `listing_images` empty / migration not applied on Supabase / seed or older listings have no images; API schema doesn't include `images` in list responses (N+1 or missing field); frontend maps the wrong field name.
**Browser / platform**
- **CSP added in Phase 22 blocks images**: `img-src` lacks the storage/CDN host, `data:`/`blob:`; `Content-Security-Policy` in `vercel.json`/meta/API headers; check the browser console for "Refused to load the image".
- Mixed content (`http://` image on an `https://` page); ad-blocker/`Cross-Origin-Resource-Policy: same-origin` header set on image responses (blocks cross-origin `<img>`); `Referrer-Policy`/hotlink protection at the CDN; Vercel rewrites sending `/uploads/*` to the wrong place; Vercel image optimisation (`next/image`-style) not applicable to Vite builds.
- Lazy-loading/blur-up bug: `loading="lazy"` with `content-visibility` and zero-height container, aspect-ratio box collapsing, `onError` fallback hiding the image, `srcset` pointing to non-existent widths, service worker/PWA cache serving a stale or failed response.
- Free-tier cold start: the first image request times out (30–60 s) before the API wakes.

## Instructions
### 1. Evidence first (no fixes yet)
- On the hosted site open a listing that should have images. Record for 3 listings: the `GET /api/v1/listings` JSON (image fields), each image URL, **HTTP status, response headers (content-type, cache-control, CORS, CORP, CSP)**, and console errors. `curl -I` the same URLs. Check bucket listing (object exists?), bucket policy/ACL/public-access, CORS config, endpoint/region, and which storage class the running app selected (add a startup log line: `storage=s3 bucket=<name> public_base=<url>`; never secrets).
- Check the DB: rows in `listing_images` for those listings (count, keys, `thumb_key` null?). Check Render logs for upload errors (Pillow, 413, timeouts, S3 `AccessDenied`, `SignatureDoesNotMatch`).
- State the **root cause(s)** in one sentence each, with proof, before changing code.

### 2. Fix storage and delivery properly
- **One storage abstraction** (`Storage` protocol) with a startup **self-test** (write → read → delete a tiny object; fail loudly in production if S3 is configured but unusable; never silently fall back to local disk in production).
- **Public product images:** serve through a **public bucket/CDN URL** (e.g., R2 public domain / CloudFront / Supabase public bucket) with immutable, content-hashed keys (`listings/{id}/{sha256}.webp`), `Cache-Control: public, max-age=31536000, immutable`, correct `Content-Type`, **no** `Content-Disposition: attachment`, no `Cross-Origin-Resource-Policy: same-origin`, CORS for the site origin. Store only keys in DB; build URLs from one `PUBLIC_MEDIA_BASE_URL` setting (documented in `.env.example`). Never store expiring signed URLs in the DB or React Query cache.
- **Private files (NID images, chat attachments)** stay private: short-lived pre-signed URLs generated per request, or streamed by an authorised API endpoint **with `fetch` + blob** (as admin KYC does), never public.
- **Upload pipeline:** Docker image includes `libjpeg`, `libwebp`, `zlib` for Pillow; re-encode to WebP (+ JPEG fallback if needed), strip EXIF, generate thumbs (e.g., 320/640/1280 w), write all variants, return `images: [{id, url, thumb_url, w, h, blurhash}]` in list **and** detail endpoints (single query, no N+1); direct-to-bucket **pre-signed PUT** uploads (bypasses the free Render instance and its body limits/timeouts) with server-side verification (HEAD, size, magic bytes) before attaching; retry + progress UI; orphan cleanup job.
- **Backfill:** a script that finds listings whose image keys don't exist in the bucket, reports them, and lets me re-upload (do **not** invent images; no demo data).
- **CSP/headers:** update `img-src` to exactly: `'self' data: blob: <PUBLIC_MEDIA_BASE_URL host>`; keep the rest strict (document in `docs/06-SECURITY.md`); test it.
- **Frontend `<ProductImage>`** component (the only way product images are rendered): `srcset/sizes`, fixed `aspect-ratio` box (no layout shift), blurhash/dominant-colour placeholder, `loading="lazy"` (first row `fetchpriority="high"`), graceful **designed fallback** (neutral illustration + "No photo") only when there is truly no image, and an `onError` retry with a cache-busting variant once before showing the fallback; used by cards, product gallery, cart, orders, My listings, chat previews.

### 3. Make the whole website fast (measure first, then fix)
- Baseline on the hosted site: Lighthouse mobile (Home, Browse, Product, Jobs), WebPageTest/`vercel` speed insights if available, API p50/p95 per endpoint (add server timing + `Server-Timing` header), DB query counts for Home/Browse/Product (add a query-count test), bundle report. Paste the numbers.
- **Cold starts (Render free):** keep-alive ping `/health` every 10 min (external monitor), warm DB pool on startup, frontend shows a calm "server is waking up" state instead of errors; **cache public API responses at the edge** (Vercel rewrites + `Cache-Control: public, s-maxage=60, stale-while-revalidate=600` for guest-safe GETs such as categories, institutions, listings pages, `/public/stats`) so most visitors never wake the backend; prefetch on hover/viewport (TanStack Query), `staleTime` tuned, request de-duplication.
- **Region latency:** report regions of Vercel functions/edge, Render, Supabase (ap-southeast-2 Sydney) and Upstash; recommend co-locating (e.g., Singapore for Render + Supabase if possible); reduce chatty requests (batch endpoints: home aggregates in one call).
- **Database:** `EXPLAIN ANALYZE` the slow queries; add the missing indexes (listings by status/created_at/category/institution/price, FKs, `listing_images(listing_id, position)`, notifications by user/read), keyset pagination, select only needed columns, avoid loading encrypted fields for public lists, trigram index for search, pool settings from Phase 24.
- **Frontend:** route-level code-splitting (admin/delivery/shop lazy), tree-shake icons, `React.memo`/virtualised long lists, no layout thrash from cursor/animation effects (rAF, `will-change`, pause when tab hidden), fonts preloaded + `font-display: swap` + subset, `preconnect` to API/media hosts, Brotli on Vercel, remove unused deps, PWA caching strategy (stale-while-revalidate for media/reference data; never cache auth/API mutations).
- **Targets:** Lighthouse mobile ≥ 90 on Home/Browse/Product; LCP < 2.5 s on throttled 4G (hero/product image is usually the LCP: preload it); CLS < 0.05; INP < 200 ms; API p95 < 400 ms for cached/warm list endpoints; main JS < 250 kB gz; zero image 4xx/5xx.

### 4. Tests (write the failing test first)
- Backend: storage self-test + fail-fast; upload → variants + `images` in list/detail; `thumb_url` always present; image URLs resolve under `PUBLIC_MEDIA_BASE_URL`; private files never public; Pillow formats available in the container (`docker build` + test); N+1 guard (query-count) for listings endpoints.
- Frontend: `<ProductImage>` fallback/retry/aspect ratio; CSP header test asserting `img-src` includes the media host.
- Playwright on **staging/prod URL**: browse → every card's `<img>` has `naturalWidth > 0` (assert all images load), upload a real test image through the UI → appears on card, product page, My listings; console has no CSP/CORS/404 errors; Lighthouse CI budget.

### 5. Security review (Opus 5.5, short)
Public vs private object separation, no listing of the bucket, key naming can't be guessed or overwritten, upload size/type limits, pre-signed PUT scoped to one key + short expiry + content-type + max size, EXIF stripped, no SSRF/path traversal, CSP minimal, no secrets in the bundle/logs.

## Verification (show evidence)
Before/after: network table of image URLs with status codes; screenshots of Home, Browse, Product, My listings with images on mobile + desktop (bn/en, dark/light); `make lint test build`; Lighthouse before/after numbers; API timing table; updated `.env.example` (`PUBLIC_MEDIA_BASE_URL`, storage vars), `docs/TROUBLESHOOTING.md` (image checklist), `docs/RUNBOOK.md`.

## Done when
Every listing image loads on the hosted site (automated test proves all `<img>` render), uploads work from the UI without hitting Render limits, private files stay private, the root cause is named with a regression test, and the speed numbers meet the targets (or you state exactly which target is blocked by the free-tier hosting and what upgrade fixes it).
