# Design: admin cockpit (Phase 12)

Date: 2026-11-28. Status: **approved 2026-11-28**. Source: `prompts/phase-12-admin-analytics.md`.
Items marked **(call)** were chosen while writing this design and have not been confirmed by the product owner.

## 1. Intent
An admin can see how the marketplace is doing and moderate efficiently.

**Goals:** a date-filtered dashboard; audited CSV/XLSX exports; moderation with real consequences (takedown, warning, strike, suspension, appeal); courier management; fast, paged admin tables.

**Non-goals:** a geographic map (areas have no coordinates or boundaries); scheduled or emailed reports; weighted strike points; automatic content detection; moderator roles below admin; takedown of job posts or photos.

**Anti-goals (failure even if it "works"):** a number nobody can reproduce from the database; PII leaving in an export without a fresh authenticator code or without an audit row; a suspended or taken-down thing that can be brought back by its owner; a list that grows without limit.

## 2. Constraints
- All `CLAUDE.md` rules: logic in `services/`, order transitions only through `order_state.py`, `Decimal` money, UTC storage, explicit auth on every route with ownership tests, no PII in logs, every string in `en.json` and `bn.json`, 360 px, dark and light, reduced motion, no demo data.
- Tests run on SQLite and PostgreSQL; every query must work on both.
- New dependencies, approved 2026-11-28: **Recharts** (frontend), **openpyxl** (backend). No others without asking.
- Read the `dataviz` skill before writing chart code.
- Schema changes go in a new migration, `0011`.

## 3. Approaches

| Approach | Trade-off |
|---|---|
| **1. Live SQL aggregates, Recharts, openpyxl (chosen)** | Always current, one code path; slows down as data grows, so ranges are capped |
| 2. Daily summary tables / materialised views | Fast at scale; numbers lag, past days need recalculating, matviews do not run on SQLite |
| 3. Live queries, hand-written SVG and XLSX | No new dependencies; much more code, risk of broken files and poor charts |

Chosen by the product owner: no real users yet, so no scale problem. All queries live in `services/analytics.py`, so summaries can replace them later.

Strikes, also chosen by the product owner: a fixed rule (not weighted points, not flag-only).

## 4. Dashboard
On `/admin`, below the existing to-do counts **(call)**. `GET /admin/analytics?from=&to=`.

Range: whole days in **Asia/Dhaka**, inclusive; default last 30 days; maximum 366 days; presets 7 / 30 / 90 / 365 **(call)**. Admin accounts are excluded from user counts. Every definition below is a **(call)** and is shown as help text beside its number.

| Metric | Definition |
|---|---|
| Signups per day | Accounts created that day; days with none show 0 |
| KYC queue | Now (ignores the range): submissions waiting, age of the oldest, median age. In range: median time from submission to decision |
| Orders by status | Orders created in the range, by their current status |
| GMV | `items_total + delivery_fee` of `completed` orders whose `completed_at` is in the range, cash included; item value and fees also shown apart; refunded orders excluded |
| Fees collected | `fee_amount` of verified payments, by `verified_at` |
| Fees refunded | `buyer_amount - item_refund` of approved or paid refunds, by `approved_at` |
| Fees paid out | Courier payouts, by `paid_at` |
| Commission | Platform revenue posted to the ledger in the range |
| Owed to couriers | Now: total courier payable balance |
| Courier rating | Mean of delivery reviews created in the range, with the count |
| Delivery time | Mean and median from the last move to `courier_assigned` until `delivered_at`, for orders delivered in the range |
| Dispute rate | Of orders delivered in the range, the share that ever moved to `disputed`; shown as "n of m" |
| Top universities / districts | Top 10 by orders created and by signups, using the buyer's / user's profile university and area (rolled up to district) |

Empty denominators show "no data", never 0 %. Money is returned as exact strings. Charts: signups per day (columns), orders by status (bars), fees collected and paid out per day (two series), top lists (bars). Each chart has a table alternative. Recharts stays inside the admin chunk.

## 5. Exports
New page `/admin/exports`, named **Exports** because "Reports" already means abuse reports **(call)**.

- Datasets: orders, payments, payouts, couriers, users. Formats: CSV, XLSX. Filtered by the date the row was created.
- `POST /admin/exports/{dataset}` with format, range and optional `totp_code`.
- **Masked by default:** email, phone, wallet numbers, delivery address, courier home address and courier areas. A fresh authenticator code (`require_totp`; one code covers one export) unmasks that file. A wrong code fails the request and counts towards the lockout. Names are not masked **(call)**.
- Never exported, masked or not: NID number or images, date of birth, student ID, password or TOTP data, storage keys, tokens.
- Every export writes an audit row: dataset, format, range, row count, unmasked yes/no. No file is stored on the server. Responses are `no-store`.
- At most 50,000 rows; above that the request is refused with a stable error code asking for a shorter range **(call)**.
- Excel safety: CSV is UTF-8 **with BOM** (so Bangla reads correctly) and CRLF; text starting with `= + - @`, tab or CR is neutralised in CSV and stored as plain text in XLSX; phone numbers and TrxIDs are text; money is a 2-decimal numeric cell in XLSX and an exact string in CSV; dates are Dhaka time, labelled in the header. Column headers are English **(call)**.

## 6. Moderation

### Data (migration 0011)
- `sanctions`: user, kind (`warning` | `strike`), reason, report (optional), issued by, expires at (strikes), revoked at / by / reason.
- `appeals`: sanction (unique), user, text, status (`pending` | `accepted` | `denied`), decided by / at, decision note.
- `users.suspension_source`: `strikes` | `admin` | empty. Empty on an already suspended row counts as `admin`.

### Rules (`services/moderation.py`)
- **3 active strikes suspend the account; a strike expires after 90 days** (both settings). Active = strike, not revoked, not expired. Decided by the product owner.
- Warnings never count and cannot be appealed **(call)**.
- One function recomputes an account's state after a strike is issued or revoked, after an appeal decision, and from a scheduler job every 10 minutes (expiry).
- Auto-suspension revokes all sessions, applies only to `active` / `pending_kyc` accounts, and never overrides `blocked` or `closed`.
- It lifts itself when active strikes drop below 3: `active` if the NID is approved, `closed` if the latest submission was rejected, else `pending_kyc` with the old deadline **(call)**.
- A manual block or suspension sets source `admin` and is never lifted automatically.
- No sanction on yourself or on another admin.
- Before issuing a strike that would suspend, the screen lists the user's open orders and asks to confirm, because a suspended seller or courier cannot finish them **(call)**.
- Users get an in-app notice for warning, strike, takedown and appeal decision; suspension and its lifting are also emailed.

### Appeals
- One appeal per strike, while the strike is active; 10 to 2000 characters. Accepting revokes the strike; denying needs a note.
- Signed-in users see their standing and appeal at `/app/standing`.
- A user suspended **by strikes** who passes password and authenticator at login gets no session, only a 15-minute appeal token that works on "my strikes" and "send appeal" and nothing else. Every other sign-in, reset and recovery path stays closed. Manual suspensions and blocks get no appeal **(call)**.
- Admin queue `/admin/appeals`, oldest first. With one admin, the issuer may decide the appeal (same as refunds today) **(call)**.

### Reports and listings
- Bulk action on up to 100 selected reports: investigating, resolved, dismissed, with a note. All or nothing; audited per report.
- Takedown from a report or a listing: reason required, listing becomes `removed`, optional strike to the seller in the same step. An admin can restore it (back to `active`, or `sold` when stock is 0) **(call)**. Accepting an appeal does not restore listings by itself **(call)**.
- Warn or strike the person behind a report from the report row; the server works out who that is per target type.

### Two existing holes to close here
1. A seller can **undo a takedown**: deleting a `removed` listing makes it `archived`, which the seller can set back to `active` (`archive_listing` does not check the status).
2. Listings of **suspended, blocked or closed sellers** stay searchable and orderable. Hide them and refuse new orders and cart additions.

## 7. Couriers
`/admin/couriers`, admin only; every view is audited.
- **Coverage:** table by district: approved couriers serving it, how many are available, delivery orders in range, with a bar for scanning; filter to districts with orders and no courier. No geographic map.
- **Performance** per courier: offers made and selected, deliveries, mean delivery time, rating and count, disputes, cancellations after assignment. Rating is computed from reviews, because the stored `DeliveryProfile.rating` is **never updated** today; fix that too, so the courier's own screen is right. Found while planning: a delivery review also **overwrites the courier's seller rating** with the delivery average; fix that, and recompute both from reviews in migration `0012`.
- **Rules compliance:** acknowledged version against the active one; filter "behind".
- **Suspend / reinstate the courier role** with a reason (the account keeps working). Open offers are withdrawn, orders waiting for the fee go back to courier selection, orders already assigned can still be finished **(call)**.

## 8. Tables, filters, shortcuts
- Every admin list returns `{items, total, page, page_size}` (default 25, maximum 100): users, orders, payments, payouts, payouts due, refunds, reports, appeals, KYC, recovery, role applications, disputed contracts, couriers, audit log.
- Search and filters move to the server, so they cover all pages. Queues stay oldest first.
- Unbounded **non-admin** lists get a hard cap, noted in the roadmap if they need real paging later; reference data (areas, institutions, categories) is left alone **(call)**.
- Page and filters live in the URL. Saved filters: named, up to 10 per page, in the browser's local storage; search text is never saved because it can be a phone number **(call)**.
- Shortcuts: existing `g` keys plus the new pages; `x` selects a row, `[` and `]` change page; listed in the `?` dialog and covered by its off switch.

## 9. Build order
Each stage ends with `make lint test build` passing.
1. Pagination, server filters, saved filters, shortcuts.
2. Analytics service and dashboard.
3. Exports.
4. Sanctions, appeals, takedown, bulk actions, the two holes.
5. Couriers.
6. Docs: `03-WORKFLOWS` (moderation, appeal), `05-DATA-MODEL`, `06-SECURITY`, `08-FILE-STRUCTURE`, roadmap, threat notes for the appeal token.

## 10. Testing and done
- Every metric: a test on data the test itself creates, with hand-computed expected values, including Dhaka-midnight boundaries, empty ranges and zero denominators.
- Exports: masking, step-up, replayed code, audit row, formula injection, Bangla text, row cap; files read back with `csv` and `openpyxl`. Opening one of each in real Microsoft Excel is a manual check.
- Moderation: third strike, expiry, accepted appeal, manual suspension untouched, appeal token refused everywhere else, one user cannot read or appeal another's strike.
- Every new route: non-admin refused; every `{id}` route has an ownership or not-found test.
- Browser check of new screens at 360 px, both languages and themes.

## 11. Left to the builder
Endpoint and component names, SQL shape (medians may be computed in Python), chart styling within the design tokens, how a large page file is split.

## 12. Noted, not changed
- Phase 11 (deploy) is not done; nothing here depends on it.
- The existing payouts-due screen and CSV, and the users screen, show full numbers without a step-up code. Left as they are: the new masking rule covers the Exports page only **(call)**.
