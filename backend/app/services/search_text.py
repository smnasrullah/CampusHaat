"""Text normalisation for search, Bangla and English. Applied to stored text AND to queries, so both sides agree.

Changing anything here changes what should be stored: run `python -m app.scripts.reindex_search` afterwards.
No imports from the rest of the app (the models use this module).

Bangla-friendly folding merges spellings people mix up when typing: long/short i and u, the three sibilants,
na/ṇa, ja/ya, ra/ṛa/ṛha, khanda-ta/ta, anusvara/nga; chandrabindu and joiners are dropped; Bangla digits become 0-9.
English: case folded and accents removed ("Café" = "cafe").
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable

MAX_TOKENS = 8

_FOLD = str.maketrans(
    {
        "ঈ": "ই",  # ঈ -> ই
        "ী": "ি",  # ী -> ি
        "ঊ": "উ",  # ঊ -> উ
        "ূ": "ু",  # ূ -> ু
        "ণ": "ন",  # ণ -> ন
        "শ": "স",  # শ -> স
        "ষ": "স",  # ষ -> স
        "য": "জ",  # য -> জ   (য় is protected below)
        "ৎ": "ত",  # ৎ -> ত
        "ঙ": "ং",  # ঙ -> ং
        "ঁ": None,  # ঁ
        "়": None,  # any nukta left over
        "‌": None,  # zero-width non-joiner
        "‍": None,  # zero-width joiner
        "­": None,  # soft hyphen
        "﻿": None,
        **{chr(0x09E6 + d): str(d) for d in range(10)},  # ০-৯
    }
)
_ISBN_LIKE = re.compile(r"[0-9][0-9\- ]{8,}[0-9xX]")


def normalize(text: str | None) -> str:
    if not text:
        return ""
    t = unicodedata.normalize("NFKD", text)
    t = "".join(c for c in t if not "̀" <= c <= "ͯ")  # Latin accents only; Bangla vowel signs stay
    t = unicodedata.normalize("NFC", t)
    # the three nukta letters stay decomposed under NFC: ড় ঢ় -> র, and য় becomes one code point so য->জ skips it
    t = t.replace("ড়", "র").replace("ঢ়", "র").replace("য়", "য়")
    t = t.translate(_FOLD).casefold()
    # keep letters, combining marks (Bangla vowel signs, hasanta) and digits; everything else separates words
    t = "".join(c if unicodedata.category(c)[0] in "LMN" else " " for c in t)
    return " ".join(t.split())


def normalize_join(parts: Iterable[str | None]) -> str:
    return " ".join(n for p in parts if (n := normalize(p)))


def compact(code: str | None) -> str | None:
    """ISBNs and course codes without separators: "978-984-..." -> "978984...", "CSE 101" -> "CSE101"."""
    return re.sub(r"[\s\-_./]", "", code) if code else None


def tokens(query: str | None) -> list[str]:
    q = (query or "").strip()
    if _ISBN_LIKE.fullmatch(q):  # a typed ISBN is one term, however it is hyphenated
        q = compact(q) or ""
    return list(dict.fromkeys(normalize(q).split()))[:MAX_TOKENS]
