"""apply UGC/DGME reconciliation to already seeded institutions

seed.py only inserts new slugs, so renames and deactivations are applied here. Each statement matches
the old seeded value and the old seed marker, so rows added or changed by an admin are left alone.
The lists are frozen on purpose: never edit them, add a new migration.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-27
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

OLD_SOURCE = "wikipedia-lists (reconcile with UGC/DGHS before launch)"

RENAMES = [
    ("national-university-bangladesh", "National University Bangladesh", "National University"),
    ("brac-university", "Brac University", "BRAC University"),
    ("asa-university-bangladesh", "Asa University Bangladesh", "ASA University Bangladesh"),
    ("sirajganj-medical-college", "Sirajganj Medical College", "Shaheed M. Monsur Ali Medical College, Sirajganj"),
    ("bashundhara-ad-din-medical-college", "Bashundhara Ad-din Medical College", "Ad-din Momin Medical College"),
    ("asgar-ali-medical-college", "Asgar Ali Medical College", "Fazlur Rahman (Asgar Ali) Medical College"),
]

# Not on the official list, closed, not started, or without a recognised authority.
DEACTIVATE = [
    "satkhira-university-of-science-and-technology",
    "aichi-medical-college",
    "bikrampur-bhuiyan-s-medical-college",
    "monowara-sikder-medical-college",
    "university-of-skill-enrichment-and-technology",
    "microland-university-of-science-and-technology",
    "ibais-university",
    "queens-university",
]

KIND_CHANGES = [("military-institute-of-science-and-technology", "public_university", "special_university")]

institutions = sa.table(
    "institutions",
    sa.column("slug", sa.String),
    sa.column("name_en", sa.String),
    sa.column("kind", sa.String),
    sa.column("is_active", sa.Boolean),
    sa.column("source", sa.String),
)


def _apply(renames, active_from: bool, kinds) -> None:
    c = institutions.c
    for slug, old, new in renames:
        op.execute(institutions.update().where(c.slug == slug, c.source == OLD_SOURCE, c.name_en == old).values(name_en=new))
    op.execute(
        institutions.update()
        .where(c.slug.in_(DEACTIVATE), c.source == OLD_SOURCE, c.is_active == active_from)
        .values(is_active=not active_from)
    )
    for slug, old, new in kinds:
        op.execute(institutions.update().where(c.slug == slug, c.source == OLD_SOURCE, c.kind == old).values(kind=new))


def upgrade() -> None:
    _apply(RENAMES, True, KIND_CHANGES)


def downgrade() -> None:
    # Only reverts rows that seed.py has not yet re-marked with a new source.
    _apply([(s, new, old) for s, old, new in RENAMES], False, [(s, new, old) for s, old, new in KIND_CHANGES])
