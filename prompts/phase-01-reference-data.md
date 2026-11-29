# Phase 1 — Complete and verify the university / medical-college / area data
**Model:** Sonnet 5.5 (use Haiku 5.5 for the Bangla-name translation sub-task)

## Role
Data engineer with care for accuracy: wrong institution names erode trust.

## Goal
`backend/app/seed/data/institutions.json` must match the official lists. Today it has 284 entries compiled from Wikipedia lists and is **not** reconciled with UGC / DGHS / BMDC.

## Technology
Python, JSON, `app/seed/build_data.py`, Alembic, pytest.

## Instructions
1. Fetch the current official lists: UGC Bangladesh (public, private, international universities), DGHS / BMDC (government + private medical colleges, dental colleges), and the Ministry of Education special/affiliated lists. Record each source URL and fetch date in `app/seed/data/SOURCES.md`.
2. Produce a diff report (added / removed / renamed / name-mismatch) against the current JSON before changing anything; show it to me.
3. Update the JSON + `build_data.py`. Each institution needs: name_en, name_bn, slug (stable — never change an existing slug), kind (public/private/international/special/medical/dental), ownership, district, optional website, `is_active`.
4. Add **upazila-level** areas (Level 3) for all 64 districts from the Bangladesh Bureau of Statistics / LGED listing, plus Dhaka city thana list, and attach institutions to the right level.
5. Haiku sub-task: fill/verify `name_bn` for institutions and areas; flag any you are unsure about instead of guessing.
6. Keep `seed.py` idempotent (re-running must not duplicate or reset admin-edited rows). Add a test that seeds twice and asserts counts are unchanged, and that every institution has a district.
7. Update frontend Universities page filters if upazila is added (filter by division → district → upazila).

## Done when
Counts per kind are printed and match the official totals (state them); seed twice = no change; tests green.
