"""Public reference data: areas (division>district>...), institutions (universities + medical colleges), categories."""
import uuid

from fastapi import APIRouter, Query
from sqlalchemy import case, func, or_, select

from app.core.deps import DB
from app.core.errors import not_found
from app.models import Area, Category, Institution
from app.models.enums import InstitutionKind, ListingKind
from app.schemas.api import AreaOut, CategoryOut, InstitutionOut, NameOut
from app.services import places
from app.services.geo import area_with_descendants

router = APIRouter(tags=["reference"])


@router.get("/areas", response_model=list[AreaOut])
async def list_areas(db: DB, parent_id: uuid.UUID | None = None, level: int | None = Query(default=None, ge=1, le=4), q: str | None = None):
    stmt = select(Area).order_by(Area.name_en)
    if parent_id:
        stmt = stmt.where(Area.parent_id == parent_id)
    elif level is None and q is None:
        stmt = stmt.where(Area.parent_id.is_(None))
    if level:
        stmt = stmt.where(Area.level == level)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Area.name_en.ilike(like), Area.name_bn.ilike(like)))
    return (await db.execute(stmt.limit(500))).scalars().all()


async def _with_district(db: DB, rows) -> list[InstitutionOut]:
    districts = await places.district_names(db, (r.area_id for r in rows))
    out = []
    for r in rows:
        name = districts.get(r.area_id)
        out.append(InstitutionOut.model_validate(r).model_copy(update={"district": NameOut(**name) if name else None}))
    return out


@router.get("/institutions", response_model=list[InstitutionOut])
async def list_institutions(
    db: DB,
    q: str | None = None,
    kind: InstitutionKind | None = None,
    area_id: uuid.UUID | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    stmt = select(Institution).where(Institution.is_active)
    if q and (term := q.strip()):
        like, begins = f"%{term}%", f"{term}%"
        named = (Institution.name_en, Institution.name_bn, Institution.short_name)
        stmt = stmt.where(or_(*(c.ilike(like) for c in named), Institution.city.ilike(like)))
        # a name that starts with the words, then a name that holds them, then a match by city only
        stmt = stmt.order_by(case((or_(*(c.ilike(begins) for c in named)), 0), (or_(*(c.ilike(like) for c in named)), 1), else_=2))
    stmt = stmt.order_by(Institution.name_en)
    if kind:
        stmt = stmt.where(Institution.kind == kind)
    if area_id:
        stmt = stmt.where(Institution.area_id.in_(await area_with_descendants(db, area_id)))
    return await _with_district(db, (await db.execute(stmt.limit(limit).offset(offset))).scalars().all())


@router.get("/institutions/count")
async def count_institutions(db: DB):
    rows = (await db.execute(select(Institution.kind, func.count()).where(Institution.is_active).group_by(Institution.kind))).all()
    return {k.value: n for k, n in rows}


@router.get("/institutions/{institution_id}", response_model=InstitutionOut)
async def get_institution(institution_id: uuid.UUID, db: DB):
    inst = (await db.execute(select(Institution).where(Institution.id == institution_id))).scalar_one_or_none()
    if inst is None:
        raise not_found("institution_not_found")
    return (await _with_district(db, [inst]))[0]


@router.get("/categories", response_model=list[CategoryOut])
async def list_categories(db: DB, kind: ListingKind | None = None):
    stmt = select(Category).order_by(Category.sort, Category.name_en)
    if kind:
        stmt = stmt.where(Category.kind == kind)
    return (await db.execute(stmt)).scalars().all()
