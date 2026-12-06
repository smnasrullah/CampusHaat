"""Search: normalisation (Bangla + English), filters, sorting, posting visibility, fixed query counts (no N+1).
Typo tolerance, full text and index use need PostgreSQL (`make test-pg`; CI runs them)."""
import pytest
from sqlalchemy import select, text

from app.core.db import SessionLocal, engine
from app.models import Category, Listing, ListingImage, Posting
from app.scripts.reindex_search import reindex
from app.services.search_text import normalize, tokens
from tests import helpers as h

postgres_only = pytest.mark.skipif(engine.dialect.name != "postgresql", reason="pg_trgm / full text: PostgreSQL only")


# ----------------------------------------------------------- normalisation
@pytest.mark.parametrize(
    "a,b",
    [
        ("গণিত", "গনিত"),  # ণ / ন
        ("শ্রেণী", "স্রেনি"),  # sibilants, long / short i
        ("বাংলা", "বাঙলা"),  # anusvara / nga
        ("পড়া", "পরা"),  # ṛa / ra
        ("পড়া", "পড়া"),  # precomposed vs. letter + nukta
        ("যন্ত্র", "জন্ত্র"),
        ("চাঁদ", "চাদ"),  # chandrabindu
        ("র‍্যাব", "র্যাব"),  # zero-width joiner
        ("১২৩", "123"),
        ("Café  AU-lait!", "cafe au lait"),
        ("উৎসব", "উতসব"),
    ],
)
def test_spelling_variants_normalise_to_the_same_text(a, b):
    assert normalize(a) == normalize(b)


def test_normalise_keeps_what_distinguishes_words():
    assert normalize("হয়") != normalize("হজ")  # য় is not folded with য / জ
    assert normalize("কাল") != normalize("কল")  # vowel signs stay
    assert tokens("  Math,  MATH das ") == ["math", "das"]
    assert tokens("978-984-123-456-7") == tokens("9789841234567") == ["9789841234567"]
    assert tokens("!!! ---") == [] and len(tokens("a b c d e f g h i j k l")) == 8


# ---------------------------------------------------------------- listings
async def seller_world(client, clock):
    admin = await h.make_admin(client, clock)
    seller = await h.register(client, clock)
    await h.verify_user(client, clock, admin, seller)
    return admin, seller


async def listing(client, seller, title: str, **kw) -> dict:
    r = await client.post("/listings", headers=seller["headers"], json={"kind": "book", "title": title, "condition": "good", "price": "100", **kw})
    assert r.status_code == 201, r.text
    return r.json()


async def titles(client, **params) -> list[str]:
    r = await client.get("/listings", params=params)
    assert r.status_code == 200, r.text
    return [x["title"] for x in r.json()["items"]]


async def test_search_matches_every_indexed_field(client, totp_clock):
    _, seller = await seller_world(client, totp_clock)
    await listing(client, seller, "Discrete Mathematics", author="Kenneth Rosen", isbn="978-0-07-338309-5", course_code="CSE 103", publisher="McGraw-Hill")
    await listing(client, seller, "উচ্চতর গণিত প্রথম পত্র", description="পুরনো কিন্তু পরিষ্কার")
    await listing(client, seller, "Littmann Stethoscope", kind="instrument", brand="3M", description="Used for one semester only")
    for q in ("discrete", "ROSEN", "9780073383095", "978-0-07-338309-5", "cse103", "CSE-103", "mcgraw", "rosen discrete"):
        assert await titles(client, q=q) == ["Discrete Mathematics"], q
    for q in ("গণিত", "গনিত", "উচ্চতর পত্র", "পরিষ্কার"):
        assert await titles(client, q=q) == ["উচ্চতর গণিত প্রথম পত্র"], q
    assert await titles(client, q="3m") == ["Littmann Stethoscope"]
    assert await titles(client, q="semester") == ["Littmann Stethoscope"]  # description
    assert await titles(client, q="rosen stethoscope") == []  # all words must match
    assert await titles(client, q="%") == [] and await titles(client, q="_") == []  # no wildcards
    assert len(await titles(client, q="   ")) == 3


async def test_search_columns_follow_edits_and_reindex_restores_them(client, totp_clock):
    _, seller = await seller_world(client, totp_clock)
    x = await listing(client, seller, "Organic Chemistry")
    assert (await client.patch(f"/listings/{x['id']}", headers=seller["headers"], json={"title": "Inorganic Chemistry"})).status_code == 200
    assert await titles(client, q="inorganic") == ["Inorganic Chemistry"]
    async with SessionLocal() as db:
        await db.execute(text("UPDATE listings SET search_title = '', search_doc = '', search_body = ''"))
        await db.commit()
        before = (await db.execute(select(Listing.updated_at))).scalar_one()
    assert await titles(client, q="inorganic") == []
    assert (await reindex())["listings"] == 1
    assert await titles(client, q="inorganic") == ["Inorganic Chemistry"]
    async with SessionLocal() as db:
        assert (await db.execute(select(Listing.updated_at))).scalar_one() == before


async def test_filters_and_sorting(client, totp_clock):
    _, seller = await seller_world(client, totp_clock)
    inst = [i["id"] for i in (await client.get("/institutions", params={"limit": 2})).json()]
    dhaka, sylhet = await h.district_id(client, "Dhaka"), await h.district_id(client, "Sylhet")
    cats = (await client.get("/categories", params={"kind": "book"})).json()
    child = next(c for c in cats if c["parent_id"])
    await listing(client, seller, "Anatomy atlas", price="900", condition="new", institution_id=inst[0], area_id=dhaka, category_id=child["id"])
    await listing(client, seller, "Physiology and anatomy", price="500", condition="good", institution_id=inst[0], area_id=sylhet)
    await listing(client, seller, "Biochemistry", price="300", condition="fair", institution_id=inst[1], area_id=dhaka, description="goes well with anatomy")

    assert set(await titles(client, institution_id=inst[0])) == {"Anatomy atlas", "Physiology and anatomy"}
    assert set(await titles(client, area_id=dhaka)) == {"Anatomy atlas", "Biochemistry"}
    assert await titles(client, condition="fair") == ["Biochemistry"]
    assert await titles(client, category_id=child["id"]) == ["Anatomy atlas"]
    assert await titles(client, category_id=child["parent_id"]) == ["Anatomy atlas"]  # parent includes children
    assert await titles(client, min_price=400, max_price=600) == ["Physiology and anatomy"]
    assert await titles(client, q="anatomy", area_id=dhaka, max_price=500) == ["Biochemistry"]
    assert await titles(client, sort="price_asc") == ["Biochemistry", "Physiology and anatomy", "Anatomy atlas"]
    assert await titles(client, sort="price_desc") == ["Anatomy atlas", "Physiology and anatomy", "Biochemistry"]
    assert await titles(client) == ["Biochemistry", "Physiology and anatomy", "Anatomy atlas"]  # newest
    # with a query, title matches come before a description-only match
    ranked = await titles(client, q="anatomy")
    assert set(ranked[:2]) == {"Anatomy atlas", "Physiology and anatomy"} and ranked[-1] == "Biochemistry"
    assert await titles(client, q="anatomy", sort="newest") == ["Biochemistry", "Physiology and anatomy", "Anatomy atlas"]
    pages = [(await titles(client, q="anatomy", page=p, page_size=1))[0] for p in (1, 2, 3)]
    assert pages == ranked
    assert (await client.get("/listings", params={"sort": "price"})).status_code == 422
    async with SessionLocal() as db:
        assert (await db.execute(select(Category.id).limit(1))).first()


# ---------------------------------------------------------------- postings
async def post(client, user, title: str, **kw) -> dict:
    r = await client.post("/postings", headers=user["headers"], json={"post_type": "task", "title": title, "description": "Enough words to describe the work.", **kw})
    assert r.status_code == 201, r.text
    return r.json()


async def found(client, user, **params) -> tuple[list[str], int]:
    r = await client.get("/postings", headers=user["headers"], params=params)
    assert r.status_code == 200, r.text
    return [x["title"] for x in r.json()["items"]], r.json()["total"]


async def test_posting_search_filters_sort_and_visibility_in_sql(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    insts = [i["id"] for i in (await client.get("/institutions", params={"limit": 2})).json()]
    poster = await h.register(client, totp_clock, institution_id=insts[0])
    mate = await h.register(client, totp_clock, institution_id=insts[0])
    other = await h.register(client, totp_clock, institution_id=insts[1])
    for u in (poster, mate, other):
        await h.verify_user(client, totp_clock, admin, u)
    dhaka, sylhet = await h.district_id(client, "Dhaka"), await h.district_id(client, "Sylhet")
    await post(client, poster, "গণিত টিউটর দরকার", skills=["ক্যালকুলাস"], budget_min="500", budget_max="800", area_id=dhaka, remote_ok=False)
    await post(client, poster, "Python homework", skills=["Python", "Pandas"], budget_min="1000", budget_max="2000", area_id=sylhet, post_type="project")
    await post(client, poster, "Campus only survey", visibility="university")
    await post(client, poster, "Secret research", visibility="private", invites=[{"email": other["email"]}])

    assert (await found(client, mate))[1] == 3 and "Secret research" not in (await found(client, mate))[0]
    assert set((await found(client, other))[0]) == {"গণিত টিউটর দরকার", "Python homework", "Secret research"}
    assert (await found(client, poster))[1] == 4 and (await found(client, poster, mine=True))[1] == 4
    # paging happens in the database, over visible rows only
    pages = [await found(client, mate, page=p, page_size=2) for p in (1, 2)]
    assert [len(p[0]) for p in pages] == [2, 1] and {p[1] for p in pages} == {3}
    assert (await found(client, other, q="secret"))[0] == ["Secret research"]
    assert (await found(client, mate, q="secret"))[0] == []

    assert (await found(client, mate, q="গনিত"))[0] == ["গণিত টিউটর দরকার"]
    assert (await found(client, mate, q="pandas"))[0] == ["Python homework"]  # skills
    assert (await found(client, mate, q="ক্যালকুলাস"))[0] == ["গণিত টিউটর দরকার"]
    assert (await found(client, mate, area_id=sylhet))[0] == ["Python homework"]
    assert (await found(client, mate, post_type="project"))[0] == ["Python homework"]
    assert (await found(client, mate, remote_ok=False))[0] == ["গণিত টিউটর দরকার"]
    assert (await found(client, mate, institution_id=insts[1]))[1] == 0
    assert (await found(client, mate, min_budget=900))[0] == ["Python homework"]
    assert (await found(client, mate, max_budget=900))[0] == ["গণিত টিউটর দরকার"]
    assert (await found(client, mate, sort="budget_high"))[0][0] == "Python homework"
    assert (await found(client, mate, sort="budget_low"))[0][0] == "গণিত টিউটর দরকার"
    assert (await found(client, mate, sort="deadline"))[1] == 3
    async with SessionLocal() as db:
        assert (await db.execute(select(Posting.search_doc).where(Posting.title == "Python homework"))).scalar_one() == "python homework python pandas"


# ------------------------------------------------------------- no N+1
async def add_listings(seller_id: str, n: int, area_id: str) -> None:
    import uuid

    async with SessionLocal() as db:
        for i in range(n):
            x = Listing(seller_id=uuid.UUID(seller_id), kind="book", title=f"Algebra volume {i}", condition="good", price=10 + i, area_id=uuid.UUID(area_id), images=[])
            x.images = [ListingImage(key=f"listings/{uuid.uuid4().hex}/{j}.webp", thumb_key=f"listings/{uuid.uuid4().hex}/{j}_t.webp", position=j) for j in range(2)]
            db.add(x)
        await db.commit()


async def statements_for(client, count_queries, url: str, expect: int, headers=None, **params) -> int:
    with count_queries() as statements:
        r = await client.get(url, headers=headers or {}, params=params)
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(body["items"] if isinstance(body, dict) else body) == expect
    return len(statements)


async def test_listing_search_query_count_does_not_grow_with_results(client, totp_clock, count_queries):
    _, seller = await seller_world(client, totp_clock)
    dhaka = await h.district_id(client, "Dhaka")
    params = {"q": "algebra", "area_id": dhaka, "page_size": 100}
    await add_listings(seller["id"], 2, dhaka)
    few = await statements_for(client, count_queries, "/listings", 2, **params)
    few_member = await statements_for(client, count_queries, "/listings", 2, seller["headers"], **params)
    await add_listings(seller["id"], 23, dhaka)
    many = await statements_for(client, count_queries, "/listings", 24, **params)  # a guest's page is capped
    assert many == few and many <= 7, (few, many)  # area tree levels, count, rows, images (+ threshold on PostgreSQL)
    assert await statements_for(client, count_queries, "/listings", 25, seller["headers"], **params) == few_member


async def test_other_lists_have_fixed_query_counts_too(client, totp_clock, count_queries):
    admin = await h.make_admin(client, totp_clock)
    me = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, me)
    friend = await h.register(client, totp_clock)

    async def talk(other_id: str) -> str:
        r = await client.post("/conversations", headers=me["headers"], json={"other_user_id": other_id, "first_message": "hi"})
        assert r.status_code == 201, r.text
        return r.json()["id"]

    conv = await talk(friend["id"])
    await client.post(f"/conversations/{conv}/request/accept", headers=friend["headers"])  # so `me` may send more than 3
    for i in range(2):
        await post(client, me, f"Posting number {i}")
    few_convs = await statements_for(client, count_queries, "/conversations", 1, me["headers"])
    few_posts = await statements_for(client, count_queries, "/postings", 2, me["headers"])
    few_msgs = await statements_for(client, count_queries, f"/conversations/{conv}/messages", 1, me["headers"])

    for i in range(7):
        await talk(await h.quick_user(f"Friend {i}", i))
    for i in range(2, 12):
        await post(client, me, f"Posting number {i}")
    for i in range(15):
        await client.post(f"/conversations/{conv}/messages", headers=me["headers"], json={"body": f"m{i}"})
    many_convs = await statements_for(client, count_queries, "/conversations", 8, me["headers"])
    many_posts = await statements_for(client, count_queries, "/postings", 12, me["headers"])
    many_msgs = await statements_for(client, count_queries, f"/conversations/{conv}/messages", 16, me["headers"])
    assert many_convs == few_convs and many_convs <= 16, (few_convs, many_convs)
    assert many_posts == few_posts and many_posts <= 10, (few_posts, many_posts)
    assert many_msgs == few_msgs and many_msgs <= 12, (few_msgs, many_msgs)


# --------------------------------------------------------------- PostgreSQL
@pytest.mark.postgres
@postgres_only
async def test_typos_are_tolerated_in_english_and_bangla(client, totp_clock):
    _, seller = await seller_world(client, totp_clock)
    await listing(client, seller, "Engineering Mathematics", author="H.K. Das")
    await listing(client, seller, "Gray's Anatomy for Students")
    await listing(client, seller, "রসায়ন বিজ্ঞান", description="উচ্চ মাধ্যমিক")
    await listing(client, seller, "Littmann Stethoscope", kind="instrument", isbn="9780073383095")
    for q, expected in (
        ("mathmatics", "Engineering Mathematics"),
        ("enginering mathematic", "Engineering Mathematics"),
        ("anatmy", "Gray's Anatomy for Students"),
        ("stethescope", "Littmann Stethoscope"),
        ("রসায়ণ", "রসায়ন বিজ্ঞান"),  # folded spelling
        ("রসায়ন বিজ্ঞন", "রসায়ন বিজ্ঞান"),  # a dropped vowel sign
    ):
        assert await titles(client, q=q) == [expected], q
    assert await titles(client, q="মাধ্যমিক") == ["রসায়ন বিজ্ঞান"]  # full text on the description
    assert await titles(client, q="astronomy") == []
    assert await titles(client, q="9780073383096") == []  # numbers are not fuzzy
    assert (await titles(client, q="mathematics"))[0] == "Engineering Mathematics"


@pytest.mark.postgres
@postgres_only
async def test_search_conditions_can_use_the_gin_indexes():
    from sqlalchemy.dialects import postgresql

    from app.services import search

    async with SessionLocal() as db:
        cond, _ = await search._match(db, Listing, "anatomy")
        sql = str(select(Listing.id).where(cond).compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))
        await db.execute(text("SET LOCAL enable_seqscan = off"))
        plan = "\n".join(r[0] for r in (await db.execute(text("EXPLAIN " + sql.replace("%%", "%").replace(":", r"\:")))).all())
    assert "ix_listings_search_doc_trgm" in plan and "ix_listings_search_body_fts" in plan, plan
