"""Search columns shared by listings and postings.

Each searchable row keeps a normalised copy of its text (services/search_text.py), refreshed on every ORM insert and
update. PostgreSQL indexes: pg_trgm GIN on the short fields (substring + typo matching), full-text GIN on the long one.
SQLite (tests, quick local start) uses the same columns with plain LIKE.
"""
from collections.abc import Callable

from sqlalchemy import DDL, Index, Text, event, func, literal_column
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.services.search_text import normalize, normalize_join

# part of PostgreSQL contrib and "trusted": the database owner may create it. Migration 0008 does the same.
event.listen(Base.metadata, "before_create", DDL("CREATE EXTENSION IF NOT EXISTS pg_trgm").execute_if(dialect="postgresql"))


class SearchColumns:
    search_title: Mapped[str] = mapped_column(Text, default="", server_default="")
    search_doc: Mapped[str] = mapped_column(Text, default="", server_default="")
    search_body: Mapped[str] = mapped_column(Text, default="", server_default="")


_SOURCES: dict[type, tuple[Callable, Callable, Callable]] = {}


def search_values(model: type, row: object) -> dict[str, str]:
    """The search columns for a row of `model` (an instance, or anything with the same attributes)."""
    title, doc, body = _SOURCES[model]
    return {"search_title": normalize(title(row)), "search_doc": normalize_join(doc(row)), "search_body": normalize(body(row))}


def searchable(model: type, *, title: Callable, doc: Callable, body: Callable) -> None:
    """Keep the search columns of `model` current and declare its indexes."""
    _SOURCES[model] = (title, doc, body)

    def refresh(mapper, connection, target) -> None:  # noqa: ARG001
        for name, value in search_values(model, target).items():
            setattr(target, name, value)

    event.listen(model, "before_insert", refresh)
    event.listen(model, "before_update", refresh)

    table = model.__table__
    for column in ("search_title", "search_doc"):
        Index(f"ix_{table.name}_{column}_trgm", table.c[column], postgresql_using="gin", postgresql_ops={column: "gin_trgm_ops"})
    Index(
        f"ix_{table.name}_search_body_fts",
        func.to_tsvector(literal_column("'simple'"), table.c.search_body),
        postgresql_using="gin",
        _table=table,
    ).ddl_if(dialect="postgresql")
