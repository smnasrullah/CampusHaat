# CampusHaat brand

The chosen logo is concept **B "Arcade"** (decided 5 December 2026 in Phase 17; the three concepts are in `docs/ui-direction/logo-concepts.png`, source `logos.html`; direction in `docs/ui-direction/DESIGN-DIRECTION.md` §2 and §6a). This file is the one place that says where the logo lives and how it may be used.

## The mark
Three canopy arches, a row of haat stalls and a university arcade. The two side arches use the theme's **primary** colour, the middle arch (yours) uses **accent**. The gaps are cut out with SVG masks, so the mark sits on any background and follows the theme and the role skin. Wordmark: "CampusHaat" (Inter 600, tracking −3 %) with "ক্যাম্পাসহাট" under it (Hind Siliguri 600).

| Colour | Light value | Used for |
|---|---|---|
| Green (primary) | `#076a55` | arches, `theme-color`, PWA icons |
| Amber (accent) | `#ffb52e` | middle arch |
| Paper | `#f8f6f1` | icon background, manifest `background_color` |
| Ink | `#16212e` | og.png text |

## The one way to render it
`<Logo>` from `frontend/src/components/brand/Logo.tsx` (re-exported by `components/shared`). `ArcadeMark` is private to that file.

| Prop | Values | Notes |
|---|---|---|
| `variant` | `full` (default), `mark`, `wordmark` | `mark` still reads the name out to screen readers; `compact` is an alias of `mark` |
| `size` | `sm` 16 px, `md` 32, `lg` 36 (default), `xl` 64 | the mark only |
| `animated` | boolean | the mark pops in once; ignored with reduced motion or "Reduce effects" |
| `inverse` | boolean | for surfaces filled with primary (auth side panel): arches use `primary-fg` |
| `to` | route | the logo is a link, home by default (`HOME[role]` in the consoles) |

Every rendered logo carries `data-brand-logo="<variant>"` (the e2e `v-logo-everywhere` spec looks for it).

Guard: `src/components/brand/brand.test.ts` fails if the mark is imported or drawn outside `Logo.tsx`, if a source file refers to an old logo file name, or if a generic icon stands in for the logo next to the app name.

## Where the logo appears
Public header and footer; auth layout (side panel on desktop, top bar on phones); console shells for user, delivery, shop and admin (sidebar, collapsed rail and phone header); `/dev/ui` gallery. Not in emails: they are plain text only (see `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`).

## Static files (generated)
`cd e2e && node scripts/make-icons.mjs` redraws these from the same geometry into `frontend/public/`: `favicon.svg` (own paper-coloured rounded square, so it reads on light and dark tabs), `pwa-192.png`, `pwa-512.png`, `pwa-maskable-512.png`, `apple-touch-icon.png` (180), `og.png` (1200×630). Wired in `frontend/index.html` (favicon, apple-touch-icon, `og:image`, `theme-color`), `vite.config.ts` (manifest) and `public/push-sw.js` (notification icon = `pwa-192.png`). The API's Swagger page (`/docs`, development only) shows the title and description only: FastAPI has no logo slot.

## Outside the code
The Google Form header image cannot be changed from this repository. Upload `frontend/public/pwa-512.png` (or `og.png` for a banner) in the form's **Customize theme → Header** by hand.

## Do and don't
- Do keep clear space of half the mark's height; never recolour the arches outside the tokens; never stretch.
- Don't put stock photos, other brands' marks or generated art next to or inside the logo.
