# Security pass: the student / teacher account (Phase 23-1, M8), 2026-12-08

Scope: everything Phase 23-1 added or changed for `user` accounts (commits `11858ed`..`56c33e0`): My listings and its
actions, listing photos, view counts, proposals inbox, reviews, notification targets, profile photo, university change,
deactivate / delete request, drafts, error screen, help and policy pages; plus the cross-cutting checks the phase asked
for (IDOR, XSS, CSRF on cookie endpoints, `next=` redirects, uploads, rate limits).

Method: read every new or changed route and service; for each finding a failing test first
(`backend/tests/test_security_user.py`, one test per finding, each watched failing on the old code), then the fix.

**Limit:** done by an AI assistant that also wrote the code under review. It is not an independent penetration test
(still required before real users, docs/09).

## Result
No critical or high finding. **4 medium, 3 low**; all fixed with a regression test.

| ID | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| U1 | Medium | A seller could delete or reorder the photos of a listing an admin had **removed** (destroying the evidence of the takedown), and of a **deleted** listing (a restore then brought back a different listing than the one deleted). `delete_image` / `reorder_images` only checked ownership. | `listing_images.changeable_photos`: photo changes refused with `400 listing_unavailable` for removed and deleted listings, like uploads already were. | `test_photos_of_a_removed_or_deleted_listing_stay_as_they_are` |
| U2 | Medium | Deactivating hid listings on sale but left **sold-out** ones public, still showing the seller's first name and rating, although the account was presented as gone. | Deactivation hides `active` and `sold` listings (`hidden_with_account`); signing in restores them as they were. | `test_deactivating_hides_sold_out_listings_too` |
| U3 | Medium | `POST /listings` had **no rate limit**, and `duplicate` (which copies every photo file) was limited per IP only: one account could fill storage. | Per-account limit of 30 new listings and copies an hour (`check_limit("listing_new", user id)`), on top of the IP limits. | `test_new_listings_and_copies_are_limited_per_account` |
| U4 | Medium | Category, university and district ids on create / edit were not checked: a made-up id was a **500** on PostgreSQL (foreign key) and a dangling reference on SQLite. | `listings.check_references`: `400 unknown_category` / `unknown_institution` / `unknown_area`. | `test_listings_refuse_unknown_reference_ids` |
| U5 | Low | `PUT` / `DELETE /me/avatar` by an admin (no profile row) crashed with a 500. | `403 account_type_forbidden` when the account has no profile. | `test_an_admin_has_no_profile_photo` |
| U6 | Low | Acting on someone else's **hidden** (paused, deleted, removed) listing answered `403 not_your_listing`, while a random id answered `404`: an existence oracle (ids are random UUIDs, so practical risk is small). | Someone else's hidden listing answers `404 listing_not_found`, like no listing; `403` stays for listings on show (public anyway). Same model as job posts. | `test_a_hidden_listing_of_someone_else_looks_like_no_listing` |
| U7 | Low | `/auth/refresh` and `/auth/logout` act on the httpOnly cookie alone. SameSite=Strict stops other sites' forms, but a page on a sibling subdomain (same site) or a browser ignoring SameSite could rotate the token or sign the person out. | `core/origin.py`: refuse (`403 cross_site_request`) when `Origin` is neither the web app nor the API's own host, unless the browser sends `Sec-Fetch-Site: same-origin` (the dev proxy opened as 127.0.0.1 or on a LAN). No Origin = not a browser form. | `test_cookie_endpoints_refuse_requests_from_other_sites` |

## Checked, nothing found
- **IDOR.** `GET /listings/mine` (incl. `?item=`), bulk (each id through `owned_listing`), every listing action, photo
  upload / delete / reorder, `GET /reviews/mine` (both tabs), `GET /proposals/mine`, shortlist / un-shortlist / decline
  (`own_posting`: 404 if the post is not visible, 403 if visible and not yours; outsider, applicant and other-university
  cases tested in `test_proposal_inbox.py`), proposal counts (only with `mine=true`, filtered to the poster in SQL),
  `/me/*`. Notification targets carry kind + id, never a URL; the page then loads the thing through its own access
  check.
- **XSS.** No `dangerouslySetInnerHTML`, `innerHTML` or `eval` in the frontend. Every `href` built from data is either
  server-generated (photo URLs), static (credits ledger) or validated `https://` (feedback form, report screenshot
  link). Page meta is set through `element.content`. The arrival highlight only uses `#[a-z-]+` and UUIDs in selectors.
  Policy and help text are fixed strings rendered as text.
- **Open redirect.** Every `next=` goes through `lib/safeNext.ts` (path of this app only; schemes, `//`, backslashes,
  control characters and sign-in loops dropped). Error screen links are fixed.
- **CSRF on JSON routes.** All other state-changing routes need the bearer token (memory only), and FastAPI refuses
  non-JSON bodies on JSON routes, so a cross-site form cannot reach them.
- **Uploads.** Profile and listing photos: 5 MB cap, magic bytes, decoded with a pixel limit, re-encoded to WebP (EXIF,
  GPS, appended payloads dropped), stored under random server-made names; the media routes accept only those names.
- **Account leaving.** Deactivate / delete request: `MemberUser`, password (counts towards lockout) and a fresh code,
  refused while orders, contracts, open posts or money are open, rate limited, audited; sessions revoked.
- **Drafts.** Stored per account id in `localStorage`, never invitations or photos, removed on sign-out. Only readable
  by script on this origin.
- **Error screen.** The reference is the error's type and a random mark, never its message (which may hold typed text).
- **Logging / PII.** New audit entries carry ids and counts only.

## Residual risks (not changed here)
- `owned_listing` still answers `403` for someone else's listing that is on show; harmless (it is public), kept so the
  seller UI keeps its message.
- Photo reorder and delete have no rate limit of their own (owner only, cheap, row-locked).
- Listings of a **suspended** or **blocked** seller stay on show; that is an admin decision (Phase 23-4).
- Drafts stay on the device when a session merely expires (by design, so the same person can carry on); a shared
  computer should be signed out.
- Profile photos and listing photos are public to anyone with the random URL and are not moderated (docs/09).
