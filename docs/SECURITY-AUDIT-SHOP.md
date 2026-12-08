# Security pass: the shop account (Phase 23-3), 2026-12-08

Scope: everything Phase 23-3 added or changed for `shop` accounts on branch `feat/role-shop`: `routers/shop.py` and
`services/shop/`, stock history and stock editing (`services/stock.py`, `services/listings.py`), CSV import and export
(`core/csvsafe.py`), the pickup code, the public shop page (`/public/shops/{key}`), and what a stopped shop may do.

Method: read every new or changed route and service against `docs/06-SECURITY.md` and the project checklist
(`.claude/skills/campushaat-security-review`). `tests/test_shop_security.py` reads the list of `/shop` routes from the
application, so a route added later is checked without editing the test.

**Limit:** done by an AI assistant that also wrote the code under review, on the same model. The Opus review the phase
asks for on stock and concurrency is **not** done by this document. Neither is it an independent penetration test; that
is still required before real users (docs/09).

## Result
No critical or high finding in the new code. Fixed during the phase, each with a regression test:

| ID | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| S1 | Medium | A rejected or suspended shop's items stayed on sale and its orders could still be accepted. | One rule (`services/visibility.py`) used by search, item pages, saved items, chat and ordering; accepting checks approval. Accepted orders can still be finished. | `test_shop_console.py` |
| S2 | Medium | Setting stock wrote an absolute number, so a sale made while the form was open was undone and sold units could be sold again. | The edit sends the number it was based on (`409 stock_changed`); a CSV carries `stock_at_export` for the same purpose. | `test_stock.py`, `test_shop_csv.py`, `test_stock_concurrency.py` |
| S3 | Low | Bulk actions locked items in request order, orders in id order: two requests could deadlock. | Same lock order everywhere. | `test_stock_concurrency.py` (PostgreSQL) |
| S5 | Low | An order could be rejected with no reason and no confirmation. | The console asks for both. | `Queue.test.tsx` |
| P1 | Low | Reordering and deleting listing photos had no rate limit. | The same limit as other listing changes. | none (limit only) |

## Checked
- **Who may call.** Guests get 401 and student, courier and admin accounts 403 on every `/shop` route. Reading the
  queue, history and profile is open to a shop that is not (or no longer) approved; everything that changes or exports
  data needs approval.
- **One shop against another.** Listing edit, delete, pause, resume, sold, restore, duplicate, bulk, photos and stock
  history, and order read, code, accept, reject, ready, handover and cancel, all answer another shop with 403 / 404 and
  change nothing. Every `/shop` query filters by the signed-in account in SQL.
- **Mass assignment.** A listing create or update takes only the schema's fields: seller, shop, id, kind (on update),
  rating, views and timestamps sent with it are ignored; a status other than active / paused is refused.
  `PATCH /shop/profile` refuses unknown fields: name, address, district, licence, approval and rating cannot be set.
- **Price and stock tampering.** The order total comes from the stored price; negative, zero or excess quantities are
  refused; row locks on PostgreSQL keep parallel orders from overselling; the database forbids negative stock.
- **CSV injection.** Every cell the server writes that starts with `= + - @`, tab or carriage return is prefixed with an
  apostrophe (items, sales, top items, customers). The browser's error report holds only our own words and row numbers.
- **CSV upload.** At most 1 MB and 500 rows, `.csv`, UTF-8, no NUL bytes, known column names only; rows are validated by
  the same schemas as the form; another seller's id answers like an unknown one; all rows or none, with an
  `Idempotency-Key`; rate limited per account; audited with counts, never contents. The file is read in memory and not
  stored.
- **Buyer privacy.** The shop sees a buyer's first name. The customers report is a first name and a count.
- **Public shop page.** Approved shops with an active account only, otherwise 404. Name, district, description, hours,
  rating and items on sale; phone numbers and email addresses are masked; no address, licence, owner or internal id.
  Guest item pages gained one field, the shop's public address (`shop_slug`); ids stay private.
- **Pickup code.** The courier handoff code and its 5-try lock, reused (see `SECURITY-AUDIT-DELIVERY.md`).

## Accepted risks
- A shop can hand over without the code by writing a reason (decided for this phase). It is evidence on the timeline,
  not a money gate: pickup holds no money.
- The upload size is checked after the request has been received; the proxy's `client_max_body_size` is the first limit.
- Shops have one login (no staff accounts), so "who changed this" is always the owner (docs/09).
