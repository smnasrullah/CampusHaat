"""CSV that a spreadsheet will not run. A cell beginning with = + - @ (or a tab / carriage return) is a formula to
Excel and friends, so such a cell is written behind an apostrophe, and read back without it."""
import csv
import io
from collections.abc import Iterable

RISKY = ("=", "+", "-", "@", "\t", "\r")
BOM = "﻿"  # tells a spreadsheet the file is UTF-8 (Bangla)


def guard(value: object) -> str:
    text = "" if value is None else str(value)
    return f"'{text}" if text.startswith(RISKY) else text


def unguard(text: str) -> str:
    return text[1:] if text[:1] == "'" and text[1:].startswith(RISKY) else text


def write(columns: Iterable[str], rows: Iterable[Iterable[object]]) -> str:
    buf = io.StringIO()
    out = csv.writer(buf, lineterminator="\r\n")
    out.writerow(list(columns))
    for row in rows:
        out.writerow([guard(v) for v in row])
    return BOM + buf.getvalue()
