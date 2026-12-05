# Storefront batch A (design system + global shell) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phase 17 Steps 1–2. Add the token and motion system, a complete primitive library with a dev gallery, the Arcade logo everywhere, and the new public shell: header with scoped search and suggestions, mega-menu, mini-cart, account menu, mobile tab bar and category sheet, and a footer with a trust row.

**Architecture:** Tokens live in `src/index.css` (HSL triplets) and are mapped in `tailwind.config.js`. All motion timing comes from `src/lib/motion.ts`. Primitives live in `src/components/ui/` (one file per component, re-exported from `ui/index.tsx` so existing imports keep working). The shell lives in `src/layouts/shell/` and `PublicLayout` composes it. Server state uses TanStack Query through the existing hooks. Nothing touches auth logic or the backend.

**Tech Stack:** React 19, TS strict, Tailwind 3 tokens, framer-motion 14, @floating-ui/react (installed), lucide-react, TanStack Query, Vitest + Testing Library + msw, Playwright (e2e).

**Spec:** `docs/ui-direction/DESIGN-DIRECTION.md` (section 6a holds the decisions) and the Phase 17 brief, Steps 1–2. Research: `docs/UI-RESEARCH.md`.

## Global Constraints

- No new dependencies in batch A.
- No hard-coded colours in components; every colour is a token. `src/lib/contrast.test.ts` must pass for every new text/background pair in light, dark and all four role skins.
- Durations are only `120 / 200 / 320 / 500` ms; easings are only `standard cubic-bezier(0.2,0,0,1)`, `enter cubic-bezier(0.05,0.7,0.1,1)`, `exit cubic-bezier(0.3,0,0.8,0.15)`, and `spring {stiffness: 420, damping: 32}`. Only `transform` and `opacity` are animated.
- `prefers-reduced-motion` **or** Reduce effects (`useEffectsEnabled()` from `lib/effects.ts`) makes every animation an instant change. Pointer effects never run on touch.
- Every user-facing string goes into both `en.json` and `bn.json` (`npm run i18n` passes). Bangla is the default. Layouts must survive Bangla text 30% longer.
- Works at 360 px → 1920 px, light and dark, in all four role skins. Touch targets are 44 px. Focus is visible. axe reports 0 serious/critical.
- Fonts stay Inter + Hind Siliguri at weights 400/600 only.
- No demo or fake data: counts, badges and suggestions come from the API or are hidden.
- Floors: Lighthouse mobile ≥ 90 in every category on Home, Browse and Product, with no regression from 90 / 91 / 92; CLS < 0.05; main JS < 250 kB gz.
- Logo = concept **B · Arcade** (`docs/ui-direction/logos.html`, symbol `#B`): it replaces the box icon in the header, footer, favicon, PWA icons, apple-touch-icon and OG image.

## Review Focus

1. **Bangla header at 360 px**: Bangla labels with a signed-in member (cart, bell, account) must not overflow or push the search off screen. Expect the search on its own row, icons only, no horizontal scroll. → test in Task 6.
2. **Suggestions while the API is down or slow**: typing must never block input or throw. Expect "Cannot reach the server" in the panel and Enter still searching `/browse?q=`. → test in Task 5.
3. **Guest presses cart / wishlist / Sell / Messages in the header or tab bar**: expect the login gate with `next=` set to the current page, never a 401 page. → test in Task 6.
4. **No categories** (API empty or failing): the mega-menu and category sheet show the empty or error state with Retry, never a blank panel. → test in Task 5.
5. **Overlay stacking and focus**: mini-cart, category sheet, account menu and a Modal opened from inside them must trap focus, close on Esc, return focus to their trigger, and lock page scroll once (no double lock). → test in Task 3.

---

### Task 1: Tokens and motion

**Files:**
- Modify: `frontend/src/index.css` (`:root`, `.dark`, role skins), `frontend/tailwind.config.js`
- Create: `frontend/src/lib/motion.ts`, `frontend/src/lib/motion.test.ts`
- Modify: `frontend/src/lib/contrast.test.ts` (new pairs)

**Interfaces:**
- Produces CSS variables: `--surface-2`, `--primary-soft`, `--info`, `--info-fg`, `--e1 / --e2 / --e3` (box-shadow values), `--r-sm: 8px`, `--r-md: 12px`, `--r-lg: 18px` (admin skin: 6 / 8 / 10; delivery: 10 / 14 / 20), `--header-h: 4rem`.
- Tailwind: colours `surface-2`, `primary-soft`, `info`, `info-fg`; `boxShadow.e1/e2/e3`; `borderRadius.sm/md/lg` mapped to the `--r-*` variables; `transitionDuration.instant/quick/standard/slow` (120/200/320/500); `transitionTimingFunction.standard/enter/exit`.
- `motion.ts` exports `DUR = { instant: 0.12, quick: 0.2, standard: 0.32, slow: 0.5 } as const` (seconds), `EASE = { standard: [0.2,0,0,1], enter: [0.05,0.7,0.1,1], exit: [0.3,0,0.8,0.15] } as const`, `SPRING = { type: 'spring', stiffness: 420, damping: 32 } as const`, the variants `fade`, `rise` (y 8 → 0), `sheetRight`, `sheetBottom`, `pop` (scale 0.96 → 1), `burst` (heart), `bump` (badge), and `useMotion(): { reduced: boolean; v: <T extends Variants>(variants: T) => T }`. When reduced, `v()` returns the same keys with `transition: { duration: 0 }` and no `x/y/scale`.

- [ ] **Step 1: Write failing tests**: `motion.test.ts` covers `DUR` values equal to `[0.12, 0.2, 0.32, 0.5]`; `useMotion().v(rise)` under `data-effects="off"` has `hidden` without `y` and a transition duration of 0; with effects on it keeps `y: 8`. `contrast.test.ts` adds `fg on surface-2`, `primary on primary-soft` and `info-fg on info` at ≥ 4.5 for every theme × skin.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/lib/motion.test.ts src/lib/contrast.test.ts` from `D:\` (upper-case drive). Expected: FAIL.
- [ ] **Step 3: Implement the tokens** (values in DESIGN-DIRECTION §3: light `--surface-2: 42 22% 92%`, `--primary-soft: 160 40% 91%`, `--info: 212 80% 38%`; dark `196 20% 15%`, `166 50% 14%`, `212 90% 72%`; role skins derive `--primary-soft` from their own hue) and `motion.ts`. Replace `.page-enter` and `.skeleton` timings with the new durations.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(web): design tokens and motion system`

### Task 2: Primitives part 1 (actions and indicators)

**Files:**
- Modify: `frontend/src/components/ui/index.tsx` (Button, Badge, Skeleton, EmptyState keep their signatures)
- Create in `frontend/src/components/ui/`: `IconButton.tsx`, `Chip.tsx`, `Price.tsx`, `Rating.tsx`, `Avatar.tsx`, `QuantityStepper.tsx`, `Breadcrumb.tsx`, `Pagination.tsx`, `Stepper.tsx`, `primitives.test.tsx`
- Create: `frontend/src/components/brand/Logo.tsx`; modify `components/shared.tsx` so `Logo` re-exports it

**Interfaces:**
- `Button` gains press feedback (`active:scale-[.97]`, 120 ms) and keeps `loading` (spinner + `aria-busy`). No ripple element: it would add DOM and layout work on every press, and the scale press is the brand's feedback.
- `IconButton({ label: string; icon: LucideIcon; badge?: number; onClick?; to? })`: 44 px, `aria-label=label`; the badge shows `num(badge)` when > 0 and bumps with the `bump` variant when the number changes.
- `Chip({ selected?: boolean; onClick?; onRemove?: () => void; children })`: `aria-pressed` when toggleable; the remove button is labelled with `t('common.remove')` + the chip text.
- `Price({ value: string | number; size?: 'sm'|'md'|'lg'; tag?: boolean })` uses `taka()`; `tag` renders the amber `.price-tag`.
- `Rating({ value: number; count?: number; size?: 'sm'|'md' })`: read-only stars plus `rating()` text; accessible name `t('rating.aria', { value, count })`; renders nothing when `count === 0`.
- `Avatar({ name: string; src?: string; size?: 24|32|40|56 })`: falls back to the initial on `primary-soft`.
- `QuantityStepper({ value: number; min?: number; max: number; onChange(n: number) })`: − / input / +; clamps; accepts Bangla digits typed into the input; buttons are disabled at the bounds.
- `Breadcrumb({ items: { label: string; to?: string }[] })`: the last item has `aria-current="page"`.
- `Pagination({ page: number; pages: number; onPage(n: number) })`: prev/next, current page `aria-current`, at most 7 buttons with ellipses.
- `Stepper({ steps: string[]; current: number })`: an `<ol>`; the progress line scales with `transform: scaleX` (320 ms standard).
- `Logo({ to?: string; compact?: boolean })`: the inline Arcade SVG (three arches; the middle arch is `accent`, the side arches `primary`, the cut-outs `bg`), plus the wordmark "CampusHaat" and "ক্যাম্পাসহাট" under it; `compact` = mark only with an sr-only name. The SVG uses `currentColor`/CSS variables only.

- [ ] **Step 1: Write failing tests** in `primitives.test.tsx`: `Price` renders `৳১,৪৫০` in bn and `৳1,450` in en for `"1450.00"`; `QuantityStepper` clamps to `max` and turns typed `"৩"` into 3; `Rating` with count 0 renders nothing and with `4.5, 12` has an accessible name containing "4.5"; `Pagination` with `page=5, pages=20` renders 7 controls and marks 5 `aria-current="page"`; `Breadcrumb` marks the last item `aria-current="page"`; `IconButton` with `badge=3` has the accessible name `label (3)`; `Logo` has the link name "CampusHaat" when `compact`.
- [ ] **Step 2: Run** `npx vitest run src/components/ui/primitives.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the components above, with the new strings in en/bn (`rating.aria`, `pagination.*`, `stepper.*`, `quantity.*`, `common.remove`).
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run i18n`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): primitives for actions, prices, ratings, steps and the Arcade logo`

### Task 3: Primitives part 2 (overlays and disclosure)

**Files:**
- Create in `frontend/src/components/ui/`: `Tabs.tsx`, `Accordion.tsx`, `Tooltip.tsx`, `Popover.tsx`, `Sheet.tsx`, `overlays.test.tsx`
- Modify: `components/ui/index.tsx` (`Modal` animates with `pop`/`sheetRight`; export everything), `components/Toaster.tsx` (enter/exit variants, `aria-live` unchanged), `components/ui/Dropdown.tsx` (`quick` fade+scale)

**Interfaces:**
- `Tabs({ tabs: { id: string; label: string; badge?: number; panel: ReactNode }[]; value?: string; onChange?(id) })`: the WAI-ARIA tabs pattern with roving tabindex; ← → Home End; the active underline moves with `layoutId` (the `standard` spring); panels are lazy (rendered once visited). Batch B builds the product page's Details / Seller reviews / Ask the seller on it.
- `Accordion({ items: { id; title; content }[]; multiple?: boolean })`: `button[aria-expanded]` + region; height animates via `grid-template-rows 0fr→1fr` (CSS, 320 ms), because framer-motion height animation would animate layout.
- `Tooltip({ content: string; children: ReactElement })` with floating-ui: opens on hover (after 300 ms) and on focus, Esc closes it, `role="tooltip"` + `aria-describedby`; never the only label of a control.
- `Popover({ trigger: ReactElement; children; placement? })` with floating-ui: click/Enter opens it, outside click and Esc close it, focus returns to the trigger.
- `Sheet({ open; onClose; side: 'right'|'bottom'|'full'; title: string; children; footer?: ReactNode })`: a native `<dialog>` like `Modal` (reuses its scroll lock via `html.modal-open` with a counter so nested overlays do not unlock early); `sheetRight`/`sheetBottom` variants; a bottom sheet can be swiped down to close (framer `drag="y"`, closes past 120 px or at velocity > 500), but only when motion is on; under reduced motion it has no drag and shows a close button.

- [ ] **Step 1: Write failing tests** in `overlays.test.tsx`: in Tabs, ArrowRight moves focus and selection to the next tab and End to the last; Accordion toggles `aria-expanded`; Tooltip appears on focus and disappears on Escape; Popover returns focus to the trigger on Escape; **nested**: opening a `Modal` from inside a `Sheet` and closing the Modal leaves `html.modal-open` set until the Sheet closes as well (Review Focus 5); a Sheet traps Tab inside itself.
- [ ] **Step 2: Run** `npx vitest run src/components/ui/overlays.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**; the scroll-lock counter lives in `ui/scrollLock.ts` (`lockScroll(): () => void`), used by both Modal and Sheet.
- [ ] **Step 4: Run** the tests plus the whole `npm test`. Expected: PASS (existing Modal/ThemeMenu tests still green).
- [ ] **Step 5: Commit** `feat(web): tabs, accordion, tooltip, popover and sheets with one scroll lock`

### Task 4: Dev gallery `/dev/ui`

**Files:**
- Create: `frontend/src/pages/dev/UiGallery.tsx`
- Modify: the router file that declares public routes (`src/App.tsx` or `src/router.tsx`; find it with `grep -rn "path: '/browse'" src`), adding a lazy `/dev/ui` route only when `import.meta.env.DEV`

**Interfaces:** consumes every primitive from Tasks 2–3. One section per component, showing each state (variants, sizes, loading, disabled, error, empty), with controls at the top for theme, language, role skin and reduce effects (reusing `setReduceEffects` and the existing theme/lang setters). Gallery labels are developer-only and English, so they are **not** i18n keys; the component strings inside are real keys. No product data.

- [ ] **Step 1:** Add the route and the page.
- [ ] **Step 2: Verify** that `npm run build` leaves no `UiGallery` chunk in `dist/assets` (check with `ls dist/assets | grep -i gallery`, expected empty), and that `npm run dev` serves `/dev/ui`.
- [ ] **Step 3: Commit** `feat(web): /dev/ui gallery of every primitive (dev builds only)`

### Task 5: Search with suggestions, mega-menu, category sheet

**Files:**
- Create in `frontend/src/layouts/shell/`: `SearchBar.tsx`, `MegaMenu.tsx`, `CategorySheet.tsx`, `shell.test.tsx`
- Modify: `frontend/src/lib/hooks.ts` (add `useSuggestions`)

**Interfaces:**
- `useSuggestions(q: string): { listings: ListingBase[]; categories: Category[]; institutions: Institution[]; isError: boolean; isFetching: boolean }`, debounced 250 ms with the existing `useDebounced`; only when `q.trim().length >= 2`. Listings come from `GET /listings?q=&page_size=5` (the query key includes `viewer`, as in `useViewer`); institutions from the existing institution search; categories are filtered locally from `useCategories()` by `name_en`/`name_bn`. Course codes appear as a fourth group: listings whose `course_code` contains `q` (from the same listing request). No new endpoint.
- `SearchBar({ variant: 'header'|'mobile' })`: a scope select for category (`category_id`) + an `InstitutionPicker` scope (`institution_id`) + the input + a submit button. It submits to `/browse?q=&category_id=&institution_id=`. The combobox pattern: `role="combobox"`, `aria-expanded`, listbox groups with headings, ↑ ↓ Enter Esc, `aria-activedescendant`. While fetching, a skeleton shows in the panel; on error the panel shows `errors.network` and Enter still submits (Review Focus 2).
- `MegaMenu()`: an "All categories" button opens a floating-ui panel with a left list of parent categories and a right panel of the hovered/focused parent's children, each linking to `/browse?category_id=`. Keyboard: ↓ opens; ↑ ↓ in the left list; → moves to the right panel; Esc closes. Empty → `EmptyState`; error → `ErrorState` with Retry (Review Focus 4).
- `CategorySheet({ open, onClose })`: a full-screen `Sheet` with parents as an accordion of children, for phones.

- [ ] **Step 1: Write failing tests** in `shell.test.tsx` (msw): typing "ab" waits 250 ms and then shows the groups from the mocked `/listings` and `/institutions`; ArrowDown + Enter on a suggestion navigates; with `/listings` returning 503 the panel shows the network message and Enter navigates to `/browse?q=ab`; the mega-menu with `/categories` returning `[]` shows the empty state, with 500 shows Retry; → from the left list focuses the first child link.
- [ ] **Step 2: Run** `npx vitest run src/layouts/shell/shell.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**; strings go under `search.*` and `megaMenu.*` in en/bn.
- [ ] **Step 4: Run** the tests and `npm run i18n`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): scoped search with suggestions, category mega-menu and phone category sheet`

### Task 6: Header, mini-cart, account menu, tab bar, footer; wire into PublicLayout

**Files:**
- Create in `frontend/src/layouts/shell/`: `Header.tsx`, `MiniCart.tsx`, `AccountMenu.tsx`, `TabBar.tsx`, `Footer.tsx`, `header.test.tsx`
- Modify: `frontend/src/layouts/index.tsx` (`PublicLayout` uses the shell; `UserArea` and the role consoles keep their sidebars but use the new `Logo`)

**Interfaces:**
- `Header()`, desktop ≥ 1024: Logo · SearchBar(header) · LangToggle · theme menu (existing) · wishlist IconButton · cart IconButton (badge = `useCart().data.length`, opens `MiniCart`) · bell (members) · `AccountMenu`. Second row: MegaMenu + links Browse / Jobs / Universities + "Sell". Sticky; after 8 px of scroll the header gets `shadow-e2`, the bg is `bg/85` with `backdrop-blur`, and the logo row height animates by **transform** only (`scaleY` on a background layer, `translateY` on the second row), so the page never reflows (no CLS). Below 1024: Logo (compact under 420 px) + cart + bell/account, with `SearchBar(mobile)` on its own row (Review Focus 1).
- `MiniCart({ open, onClose })`: a right `Sheet` listing the cart lines grouped by seller (from `useCart()`), with `QuantityStepper` and remove (using the existing `useSetCart`; removal shows an undo toast), the subtotal from `Price`, and "View cart" → `/app/cart` and "Checkout" → the existing cart page checkout. Empty → `EmptyState` with Browse.
- `AccountMenu()` (members): a Popover with name, workspace switcher (existing roles), Orders, Messages, Sell, Jobs, Wishlist, Profile, Security, Logout. Guests get Login / Sign up links with `withNext(…, here)`.
- `TabBar()` below 1024: Home · Categories (opens CategorySheet) · Sell · Messages (badge = `useUnreadMessages()`) · Account; the active indicator moves with `layoutId`; `padding-bottom: env(safe-area-inset-bottom)`; `main` gets matching bottom padding. For guests, Sell / Messages / Account route through `withNext('/login', here)` (Review Focus 3).
- `Footer()`: a trust row (NID-verified members; you choose the courier and see each fee first; students and teachers only), links (Browse, Jobs, Universities, Sell, Terms, Privacy), language + theme, © year. The copy is true statements only.

- [ ] **Step 1: Write failing tests** in `header.test.tsx`: as a guest, clicking cart/wishlist goes to `/login?next=%2Fbrowse` when on `/browse`; the tab bar's Messages and Sell do the same; for a member with 2 cart lines the cart button is named "Cart (2)" (bn digits in bn) and clicking it opens the MiniCart dialog listing both; at 360 px width (`matchMedia` mock) the header renders the mobile search row and no desktop nav; the footer contains the three trust items.
- [ ] **Step 2: Run** `npx vitest run src/layouts/shell/header.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** and wire into `PublicLayout` (remove the old header and burger sheet; keep `SkipLink`, the banners, `useRouteFocus` and `PageTransition`). Strings go under `nav.*`, `footer.*`, `miniCart.*`.
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit`, `npm run i18n`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): new public shell: header, mini-cart, account menu, tab bar, footer`

### Task 7: Logo assets everywhere

**Files:**
- Modify: `frontend/public/favicon.svg` (Arcade mark), `frontend/index.html` (`og:image` → `/og.png`; `theme-color` unchanged)
- Create: `frontend/public/og.png` (1200×630: mark + wordmark on `primary`), regenerate `pwa-192.png`, `pwa-512.png`, `pwa-maskable-512.png` (mark inside the 80% safe zone on `primary`) and `apple-touch-icon.png` (180)
- Create: `e2e/scripts/make-icons.mjs` (renders an SVG with Playwright to PNG at the sizes above; reproducible)

- [ ] **Step 1:** Write the script, run `cd e2e && node scripts/make-icons.mjs`, and check every PNG visually (Read the images).
- [ ] **Step 2: Verify** that `npm run build` precaches the new icons and that `dist/manifest.webmanifest` lists them.
- [ ] **Step 3: Commit** `feat(web): Arcade logo for favicon, app icons and the share image`

### Task 8: Batch verification and evidence

**Files:**
- Modify: e2e specs whose selectors depended on the old header (find them with `grep -rn "nav.menu\|getByRole('button', { name: /menu/i })" e2e/tests`); update the visual-regression baselines on purpose (`npx playwright test --update-snapshots` for the console snapshots), listing each changed baseline in the commit message
- Create: `e2e/tests/m-storefront-shell.spec.ts` (screenshots) and `docs/ui-screens/batch-a/`
- Modify: `docs/07-UIUX.md` (Tokens, Motion language, Shared pieces, Shell), `docs/12-TESTING-AND-CI.md`, `docs/09-ROADMAP-AND-OPEN-DECISIONS.md` (Phase 17 status row)

- [ ] **Step 1:** `m-storefront-shell.spec.ts` screenshots Home and Browse (and `/dev/ui` when run against the dev server) at 390 / 768 / 1280 / 1920 × bn/en × light/dark, plus the mega-menu open, the mini-cart open and the category sheet open, into `docs/ui-screens/batch-a/`; it runs axe on each and fails on serious/critical; it also checks reduced motion (`page.emulateMedia({ reducedMotion: 'reduce' })`): opening the mini-cart shows it at its final position within one frame.
- [ ] **Step 2: Run** `make lint test build` (from `D:\CampusHaat`) and the e2e suite (`make e2e`). Expected: everything passes except the known `TestLedgerMachine` failure, which is reported as such, not hidden.
- [ ] **Step 3: Run** Lighthouse mobile (`npx lighthouse <url> --preset=perf` is not enough: use the default mobile config with all four categories, `--output=json`) on Home, Browse and one Listing, against `npm run preview` with the e2e stack's data. Phase 8 left no script, so add `e2e/scripts/lighthouse.mjs` and document it in `12-TESTING-AND-CI.md`. Home swung 88–92 between runs in Phase 8, so take the **median of 5 runs**. Record the numbers and the gz main-JS size (`dist/assets/index-*.js`) in the roadmap row. Expected: ≥ 90 each, ≥ the old 90 / 91 / 92, CLS < 0.05, main JS < 250 kB gz.
- [ ] **Step 4: Commit** `test(e2e): batch A shell screenshots, axe and reduced motion; docs`
