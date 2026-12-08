"""A shop's catalogue as a CSV file, both ways.

Export: every item the shop keeps. `stock_at_export` records the stock the file was made with.
Import: a row with an `id` changes that item (blank cells are left alone), a row without creates a PAUSED item (it has
no photos yet). All rows or none. Stock is written only where the file's number differs from `stock_at_export`, and only
if nothing was sold or returned since: an old file never undoes a sale.
"""
from __future__ import annotations

import csv
import hashlib
import io
import uuid

from fastapi import UploadFile
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import csvsafe
from app.core.errors import bad_request
from app.models import Category, Listing, Shop, User
from app.models.enums import ListingStatus as S
from app.schemas.api import CsvErrorOut, CsvReportOut, ListingIn, ListingUpdate
from app.services import listings, stock

MAX_BYTES = 1024 * 1024
MAX_ROWS = 500
TEXT = ("title", "description", "condition", "price", "author", "isbn", "edition", "publisher", "brand", "course_code", "department")
COLUMNS = ("id", "kind", "title", "description", "condition", "price", "quantity", "stock_at_export", "low_stock_at", "category",
           "author", "isbn", "edition", "publisher", "brand", "course_code", "department", "status")


# ------------------------------------------------------------------ out
async def export(db: AsyncSession, shop: User) -> str:
    stmt = select(Listing).where(Listing.seller_id == shop.id, Listing.status.in_([S.ACTIVE, S.SOLD, S.PAUSED])).order_by(Listing.title, Listing.id)
    rows = list((await db.execute(stmt)).scalars())
    slugs = dict((await db.execute(select(Category.id, Category.slug))).all())

    def line(x: Listing) -> list[object]:
        value = {c: getattr(x, c, None) for c in COLUMNS}
        value.update(kind=x.kind.value, condition=x.condition.value, status=x.status.value, stock_at_export=x.quantity, category=slugs.get(x.category_id))
        return [value[c] for c in COLUMNS]

    return csvsafe.write(COLUMNS, [line(x) for x in rows])


# ------------------------------------------------------------------- in
async def read(file: UploadFile) -> tuple[list[dict[str, str]], str]:
    """(rows, fingerprint of the file). Refuses anything that is not a small UTF-8 CSV with our column names."""
    raw = await file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise bad_request("csv_too_large")
    if not (file.filename or "").lower().endswith(".csv") or b"\x00" in raw:
        raise bad_request("csv_unreadable")
    try:
        text = raw.decode("utf-8-sig")
        records = list(csv.reader(io.StringIO(text, newline=""), strict=True))
    except (UnicodeDecodeError, csv.Error) as e:
        raise bad_request("csv_unreadable") from e
    if len(records) < 2:
        raise bad_request("csv_empty")
    head = [h.strip().lower() for h in records[0]]
    if len(set(head)) != len(head) or not set(head) <= set(COLUMNS):
        raise bad_request("csv_unknown_column")
    if len(records) - 1 > MAX_ROWS:
        raise bad_request("csv_too_many_rows")
    rows = [{h: csvsafe.unguard(cell.strip()) for h, cell in zip(head, record, strict=False)} for record in records[1:]]
    return rows, hashlib.sha256(raw).hexdigest()


def _number(value: str) -> int | None:
    return int(value) if value.isascii() and value.isdigit() else None


def _why(error: ValidationError, row: int) -> list[CsvErrorOut]:
    kinds = {"missing": "required", "string_too_long": "too_long"}
    names = {"category_id": "category"}
    return [CsvErrorOut(row=row, column=names.get(str(e["loc"][0]), str(e["loc"][0])), code="required" if e["input"] is None else kinds.get(e["type"], "invalid"))
            for e in error.errors()]


def _same(current: object, new: object) -> bool:
    if isinstance(current, str) and isinstance(new, str):
        return current.replace("\r\n", "\n").strip() == new.replace("\r\n", "\n").strip()
    return current == new


async def run(db: AsyncSession, user: User, rows: list[dict[str, str]], *, apply: bool) -> CsvReportOut:
    """What the file would do (`apply=False`), or do it. With any error nothing is written."""
    wanted: set[uuid.UUID] = set()
    for row in rows:
        try:
            wanted.add(uuid.UUID(row.get("id", "")))
        except ValueError:
            pass
    # locked in id order, as orders lock them (order_service._locked_listings)
    stmt = select(Listing).where(Listing.id.in_(wanted), Listing.seller_id == user.id).order_by(Listing.id).execution_options(populate_existing=True)
    if apply and db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update(key_share=True)
    mine = {x.id: x for x in (await db.execute(stmt)).scalars()}
    categories = dict((await db.execute(select(Category.slug, Category.id))).all())

    errors: list[CsvErrorOut] = []
    changes: list[tuple[Listing, dict]] = []
    new: list[dict] = []
    unchanged, seen = 0, set()
    for n, row in enumerate(rows, start=2):  # row 1 holds the column names, as a spreadsheet numbers them
        given = {k: v for k, v in row.items() if v != ""}
        if not given:
            continue
        bad: list[CsvErrorOut] = []

        def refuse(column: str, code: str, bad: list = bad, n: int = n) -> None:
            bad.append(CsvErrorOut(row=n, column=column, code=code))

        data: dict[str, object] = {k: given[k] for k in TEXT if k in given}
        for column in ("quantity", "low_stock_at"):
            if column in given:
                number = _number(given[column])
                if number is None:
                    refuse(column, "invalid")
                else:
                    data[column] = number
        if "category" in given:
            if given["category"] in categories:
                data["category_id"] = categories[given["category"]]
            else:
                refuse("category", "unknown_category")

        if "id" in given:
            try:
                item = mine.get(uuid.UUID(given["id"]))
            except ValueError:
                item = None
            if item is None:
                refuse("id", "unknown_item")
            elif item.id in seen:
                refuse("id", "duplicate_id")
            elif item.status in (S.ARCHIVED, S.REMOVED):
                refuse("id", "unavailable")
            if item is None or bad:
                errors += bad
                continue
            seen.add(item.id)
            if "kind" in given and given["kind"] != item.kind.value:
                refuse("kind", "kind_fixed")
            quantity = data.pop("quantity", None)
            exported = _number(given.get("stock_at_export", ""))
            if quantity is not None and quantity != exported and quantity != item.quantity:
                if exported is not None and exported != item.quantity:
                    refuse("quantity", "stock_changed")
            else:
                quantity = None  # left as exported, or already right
            try:
                valid = ListingUpdate.model_validate(data | ({} if quantity is None else {"quantity": quantity}))
            except ValidationError as e:
                errors += bad + _why(e, n)
                continue
            if bad:
                errors += bad
                continue
            different = {k: v for k, v in valid.model_dump(exclude_unset=True).items() if not _same(getattr(item, k), v)}
            if different:
                changes.append((item, different))
            else:
                unchanged += 1
        else:
            low = data.pop("low_stock_at", None)
            try:
                valid_new = ListingIn.model_validate({"quantity": None, "kind": given.get("kind"), **data})
            except ValidationError as e:
                errors += bad + _why(e, n)
                continue
            if low is not None and low > 1000:
                refuse("low_stock_at", "invalid")
            if bad:
                errors += bad
                continue
            new.append(valid_new.model_dump() | {"low_stock_at": low})

    report = CsvReportOut(create=len(new), update=len(changes), unchanged=unchanged, errors=errors)
    if not apply:
        return report
    if errors:
        refused = bad_request("csv_has_errors")
        refused.detail["errors"] = [e.model_dump() for e in errors]
        raise refused

    for item, different in changes:
        quantity = different.pop("quantity", None)
        for key, value in different.items():
            setattr(item, key, value)
        if quantity is not None:
            listings.set_stock(db, item, quantity, stock.IMPORT, user.id)
    shop = (await db.execute(select(Shop).where(Shop.owner_id == user.id))).scalar_one()
    created = []
    for data in new:
        item = Listing(seller_id=user.id, shop_id=shop.id, status=S.PAUSED, images=[], **(data | {"area_id": shop.area_id}))
        db.add(item)
        created.append(item)
    await db.flush()
    for item in created:
        stock.opening(db, item, user.id, stock.IMPORT)
    return report
