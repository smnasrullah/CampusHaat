# Phase 17 design direction (proposal, awaiting approval)

Screenshots of the three options: `option-{a,b,c}-{1280,390}-{light,dark}.png` in this folder. The source is
`mockups.html` (open it with `?opt=a|b|c&theme=light|dark`). They are **wireframes**: every product, price and count is a
labelled placeholder (`{n}`, "৳ price", "Listing title from the API"). Nothing is invented.

Research behind these choices: `../UI-RESEARCH.md`.

## 1. Choose one: Home and product card

| | A · Haat stall, sharpened (**recommended**) | B · Course shelf | C · Dense bazaar |
|---|---|---|---|
| Idea | Keep the green stall with its amber price tag and awning, and make that the brand | Find by university → department → course code | The big-marketplace layout |
| Hero | Green stall front with an awning-scallop edge; 3 true messages take turns in place; a "Live today" board with 3 real counts | Ruled paper; a 3-part shelf picker is the hero | Category rail + carousel + count tiles |
| Card | 4:5 photo, amber tag hanging over the photo edge, condition, heart, place, seller rating | Catalogue card: coloured spine, course-code tab, small photo | 1:1 photo, green price text, 6 per row |
| Density | 4 per row on desktop, 1.6 on a phone (the next card peeks in) | 2 wide per row | 6 per row, 2 on a phone |
| Fit with today | Builds on the current tokens; AA contrast tests already pass | Brand change (ink blue + highlighter) | Loses the stall identity |
| Cost / risk | Lowest | **Needs new API aggregates** (counts per department and course code); course code is optional on listings, so shelves may look empty | Carousel JS; looks empty with few listings per category |

Why A: it is the one design nobody else has (the stall and its tag), it is honest about a young catalogue (calm rows,
not a wall of tiles), and it costs nothing in the backend. B's best idea (searching by course code) is kept as a search
suggestion group and a Browse filter. C's best ideas (the mega-menu, category tiles, density on Browse) are in the
build plan anyway.

## 2. Brand

- **Logo lock-up** (in the mockup header): a rounded-square mark with an amber awning scallop over a small stall
  front, drawn as one SVG with the current `primary`, `accent` and `primary-fg` tokens, so it follows the theme and the
  role skin. Next to it the wordmark "CampusHaat" (Inter 600, tracking −2%), and "ক্যাম্পাসহাট" under it in Hind Siliguri.
  It replaces today's generic box icon. Favicon, PWA icons and `og:image` are redrawn from the same SVG.
- **Signature**: the amber **price tag** (cards, product page, cart) and the **awning scallop** (the hero edge, empty
  states, the order-success screen). Used in those places only; nowhere else is decorated.
- **Illustrations**: small original SVG line drawings in two tokens (primary + accent) for empty and error states:
  an empty stall, a closed awning, a parcel with a courier's bicycle. Drawn by us; no stock art.
- **Icons**: lucide, which is already installed, at one stroke width of 1.75 and sizes 16 / 20 / 24. Icons sit in
  soft-tinted squares only on category tiles.

## 3. Colour tokens

The current values stay; they already pass `src/lib/contrast.test.ts` in every theme and skin. New tokens are added
around them (HSL triplets, like `index.css`):

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | 44 38% 96% (kept) | 200 24% 8% (kept) | page |
| `--card` → also `--surface` | 0 0% 100% | 200 20% 12% | cards, header |
| `--surface-2` (**new**) | 42 22% 92% | 196 20% 15% | search field, placeholders |
| `--primary` | 170 88% 22% (kept) | 168 66% 50% (kept) | brand green, the hero |
| `--primary-soft` (**new**) | 160 40% 91% | 166 50% 14% | tile backgrounds, selected rows |
| `--accent` | 41 100% 58% (kept) | 41 96% 62% (kept) | price tag, the Sell button, the cart badge |
| `--info` (**new**) | 212 80% 38% | 212 90% 72% | courier-offer explanations |
| danger / success / warn / rating | kept | kept | |

Role skins keep their own primary, accent and radius (shop indigo, delivery orange, admin blue). The new tokens derive
from each skin's primary, so every skin gets `primary-soft` for free.

**Elevation** (tinted by `--fg`, not plain grey): `--e1` hairline + 1 px (resting cards), `--e2` a soft 8–20 px shadow
(hover, sticky header after scroll, dropdowns), `--e3` 40 px (modals, sheets). In dark mode depth is a 1 px light ring
plus a darker shadow.
**Radius**: `--r-sm` 8 (chips, inputs), `--r-md` 12 (buttons, small cards), `--r-lg` 18 (cards, sheets), `full` (pills).
Skins scale them (admin stays tight).

## 4. Type

Hind Siliguri (Bangla) + Inter (Latin), as today. **Weights stay 400 and 600**: every extra weight is another file on
a slow phone (the Bangla face is about 72 kB a weight), and LCP must stay under 2.5 s. Headings get their character from
size and tracking, not from a heavier file.

| Role | Size (phone → desktop) | Weight | Notes |
|---|---|---|---|
| Display (hero) | 30 → 44 px | 600 | tracking −2.5% in Latin, 0 in Bangla; line-height 1.1 (1.4 for Bangla) |
| H1 | 26 → 34 | 600 | |
| H2 (section) | 20 → 24 | 600 | |
| Body | 15 / 16 | 400 | Bangla line-height 1.65 (kept) |
| Small / meta | 12.5 / 13 | 400 | prices and counts use `tabular-nums` |

Every layout is checked with Bangla text 30% longer than the English.

## 5. Motion language

One file, `src/lib/motion.ts`, exports the tokens and the framer-motion variants; components import them and never write
their own timings.

| Duration | ms | For |
|---|---|---|
| `instant` | 120 | press feedback, icon nudges, hover colour |
| `quick` | 200 | dropdowns, tooltips, chips, toasts |
| `standard` | 320 | sheets, drawers, modals, the hero message changing, route change |
| `slow` | 500 | count-up numbers, the order-success celebration, skeleton → content |

| Easing | Curve | For |
|---|---|---|
| `standard` | `cubic-bezier(0.2, 0, 0, 1)` | things that move or change size on screen |
| `enter` | `cubic-bezier(0.05, 0.7, 0.1, 1)` | things that arrive (sheet in, toast in) |
| `exit` | `cubic-bezier(0.3, 0, 0.8, 0.15)` | things that leave (faster than they came) |
| `spring` | stiffness 420, damping 32 | the heart burst, the cart badge bump, the tab indicator |

**Rules**: movement has a meaning (it shows where something came from or went); it never blocks input (you can click
during any animation); only `transform` and `opacity` are animated; nothing animates width, height or top; 60 fps on a
mid-range Android phone (checked in the Performance panel); one orchestrated moment per page (the hero), not a fade-up
on every section; scroll reveals only for the count-up board and the how-it-works steps.

**Reduced motion**: `prefers-reduced-motion` **or** Profile → Reduce effects (the existing `lib/effects.ts` and
`html[data-effects=off]`) turns every variant into an instant opacity change, stops the hero rotating, shows final
numbers without counting, and turns off the tilt, spotlight and cursor effects. Pointer effects never run on touch.
Tested in the browser suite with emulated reduced motion.

## 6a. Decided (5 December 2026)

1. **Direction**: Option A made compact as the base. The hero is cut to a headline, search and the count board, and
   the category tiles become one scrolling row, so the first real product row is inside the first scroll at 390 and
   1280 px. Sticky category bar and trust row stay. From C: the "All categories" mega-menu and the six-per-row
   density, on Browse results. From B: course codes as a search-suggestion group and a Browse filter. The brand and
   motion personality are A's.
2. **`GET /public/stats`**: approved. Read-only aggregate counts: active listings, institutions with at least one
   active listing, ACTIVE NID-verified members (never non-active or blocked accounts). No PII, no per-user data.
   `Cache-Control: public`, a 5-minute server-side cache, a per-IP rate limit, and a test of the exact set of keys.
   A counter of 0 is hidden. No rounding up.
3. **Dependencies**: none in batch A. `cmdk` and `recharts` are pre-approved for batch D, lazy-loaded on admin routes
   only.
4. **Logo**: replace the box icon everywhere (header, footer, favicon, PWA and apple-touch icons, OG image, later
   emails), after choosing from three concepts (`logo-concepts.png`, source `logos.html`). The mockups' stall mark is
   not assumed.

## 6. Decisions asked (answered above)

1. **Option A, B or C** (or A with something specific from B or C).
2. **Live counts need one small read-only endpoint**: `GET /public/stats` returns `{listings, institutions_served,
   verified_members}`. These are aggregate counts with no PII, cached for 5 minutes and rate-limited like the other
   public routes, with a test. Today only `/institutions/count` exists. If you say no, the board shows the university
   count only.
3. **Dependencies**: none for batch A. The hero, tabs, sheets and count-up use framer-motion and the existing
   `@floating-ui/react`, and `embla-carousel-react` is not needed because the hero rotates in place. `cmdk` (admin command
   palette) and `recharts` (earnings and KPI charts) would be asked for at batch D.
4. **Logo**: OK to replace today's box icon with the stall mark shown in the mockup header (favicon and PWA icons
   included)?

## 7. Product-page tabs (already decided, 5 December 2026)

- **Seller reviews** = the seller's reviews and rating from the existing reviews table (`GET /users/{id}/reviews` for
  members; guests see the rating and count already in the public listing, and a login prompt for the full list).
  Empty: "No reviews yet".
- **Ask the seller** = opens a chat about the listing. The `listing` conversation kind **already exists**, so no
  backend change is needed. Guests are asked to log in (with return-to); the panel is hidden on your own listing.
- The tab components take slots, so verified-purchase product reviews and product Q&A (Phase 18) plug in without a
  redesign. The roadmap entry and `prompts/phase-18-product-qa-reviews.md` are written at the end of this phase.

## 8. Floors and budgets

No regression from today's Lighthouse mobile 90 / 91 / 92 (Home / Browse / Listing). Targets: every category ≥ 90,
LCP < 2.5 s on throttled 4G, CLS < 0.05, main JS < 250 kB gzipped, axe 0 serious/critical, 60 fps animations.
