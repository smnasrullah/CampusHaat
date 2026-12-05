# UI / UX design system

## Principles
Mobile-first (Bangladesh traffic is mostly phones, 360 px is the floor) · 44 px touch targets · Bangla-first typography (Hind Siliguri) with Inter for Latin · WCAG AA contrast in both themes · motion answers an action and is off under `prefers-reduced-motion`, on touch (pointer effects) and with the "reduce effects" switch · every list has loading, empty and error states · one primary action per screen.

## Tokens
Colours, radius, control height and table density are CSS variables in `frontend/src/index.css`; Tailwind maps to them. No colours in components.
Phase 17 added `surface-2` (fields, placeholders), `primary-soft` (tiles, selected rows; each role skin sets its own), `info` / `info-fg` (courier-offer explanations), three radii `rounded-ui-sm|md|lg` (8 / 12 / 18 px; admin and shop tighter, delivery rounder; the Tailwind names `rounded-sm/md/lg` keep their own sizes) and three elevations `shadow-e1|e2|e3` (shadow tinted by the ink colour; in dark mode a light hairline plus a deeper shadow). `--header-h` is the sticky header's height (4 rem; 7.3 rem below 1024 px, where search has its own row); anything sticky under the header uses it. Brand and direction: `docs/ui-direction/DESIGN-DIRECTION.md`; logo concept B "Arcade" (`components/brand/Logo.tsx`; app icons and the share image from `e2e/scripts/make-icons.mjs`). `src/lib/contrast.test.ts` fails if a text pair drops below 4.5:1 (3:1 for field borders and rating stars) in any theme and skin: change tokens, then run `npm test`.

Dark mode = `.dark` class (system / light / dark, `ch-theme`), chosen from a menu (see Theme). Language = i18next, `bn` default (`ch-lang`); English is loaded only when chosen. Numbers, taka and dates go through `num`, `rating`, `taka`, `dateFmt`, `dayFmt` (`src/i18n`): Bangla digits in Bangla, `৳1,450` without paisa unless there is some, dates in `Asia/Dhaka`.

## Per-role skins (`html[data-role=…]`, set by `useRoleSkin`; `[data-skin=…]` scopes one element)
Since Phase 19 the skin follows the **account type**: each type is a separate account with its own sign-up, sign-in and
pages, so there is no workspace switcher. The sign-in and sign-up pages wear their type's skin (`/delivery/*` orange,
`/shop/*` indigo, `/admin/login` blue); the Join chooser shows all three cards side by side with `data-skin`.
| Role | Look | Layout | Feel |
|---|---|---|---|
| user | green, amber price tags | top nav; home = search stall under an awning, category chips, one row of cards per category | friendly marketplace |
| shop | indigo, square corners | sidebar; home = **order queue** (New → To prepare → Waiting → On the way) with one-tap accept; listings = catalogue table with stock | counter work |
| delivery | orange, large corners, 52 px controls, larger text | big availability switch; requests show the route top to bottom (no map) with one-tap fee and time chips; the next step of a job is pinned above the bottom bar | one hand, at a glance |
| admin | blue, tight corners, dense rows | sidebar; filterable tables; keyboard shortcuts | fast, audit-minded |

## Shared pieces (`components/ui`)
- `Field` ties the label, hint and error to its one control (`group` for chip sets).
- `Modal` is a native modal `<dialog>` (inert page, Esc, Tab trap, focus returns); `variant="sheet"` for phone menus and notifications.
- `QueryState` = skeleton, error with retry, empty with the next action. Use it for every list; `compact` inside popups. Its Retry never submits a surrounding form.
- Errors say why in plain words (`errors.<code>`; no answer or 502/503/504 = `errors.network`, "Cannot reach the server"). The technical detail (method, path, status) goes to the console only, never tokens or bodies.
- `Dropdown` (`ui/Dropdown.tsx`, @floating-ui/react) = a menu of one choice out of a few: opens at its button, flips above when there is no room, stays 8px inside the screen, works inside a modal dialog. `role="menu"` / `menuitemradio`, ↑ ↓ Home End Enter, Esc and outside click close it, focus returns to the button. Next to move onto it: the language switch.
- `InstitutionPicker` = combobox over the real list. 30 rows on focus, search after 250 ms, name matches first, grouped Public / Private / Medical / International / Other with the district, Bangla names where known. Loading (skeleton rows), failure (message + Retry) and "no university matches 'x'" are three different states. ↑ ↓ Enter Esc, `aria-activedescendant`.
- `CategoryChips` = "All" + categories, one scrolling row, used by Home and Browse.
- `DataTable` = table on wide screens, one card per row on phones. Rows: Tab once, `j`/`k` or arrows, Enter. The actions column stays pinned to the right.
- `LinkButton` for navigation that looks like a button (never a button inside a link).
- `toast` (`lib/toast.ts`) → `Toaster`: two live regions (polite and assertive) that are always on the page.
- Phase 17 primitives (`components/ui`, one file each, all exported from `ui/index.tsx`; every state is on `/dev/ui`, a page that exists only in development builds): `IconButton` (44 px, the count is part of its name, the badge bumps), `Chip` (toggle or removable filter), `Price` (taka in the reader's digits; `tag` = the amber price tag), `Rating` (nothing until someone rated), `Avatar`, `QuantityStepper` (takes Bangla digits), `Breadcrumb`, `Pagination` (at most seven slots), `Stepper`, `Tabs` (WAI-ARIA, one tab stop, panels kept once visited; slots for product reviews and Q&A later), `Accordion`, `Tooltip` (describes, never names), `Popover` (focus returns to its button), `Sheet` (right / bottom / full; native `<dialog>`, slides out before it unmounts, a bottom sheet can be dragged down). `Modal` and `Sheet` share one counted scroll lock (`ui/scrollLock.ts`), so a dialog opened from a sheet does not unlock the page early.
- A modal dialog (Modal, Sheet) puts the rest of the page under it and makes it inert, toasts and their live regions included: what must work while a dialog is open is rendered inside it (the mini-cart's Undo row, not a toast). Esc closes only the top dialog (`onCancel` stops propagation); a sheet the browser closes itself (second Esc, Android back) still unmounts and unlocks the page.
- A query whose state is shown inside a popover or sheet must read its fields in the component's own render: TanStack Query re-renders only for fields read during render (see `MegaMenu`).

## Form errors
A refused field is marked and its message sits under it (`fieldErrors.*`, from the browser rules in `lib/validate.ts` or the server's `validation_error`); the first one is scrolled to and focused. Anything about no field goes into `FormError` (`components/forms.tsx`) next to the submit button, which scrolls itself into view: a server problem shows a selectable, copyable reference id; no connection offers Retry. New passwords show `PasswordMeter`. Today only the sign-up form works this way; other forms show `errorMessage()` (which includes the reference id).

## Theme
Header button shows the current mode's icon and opens Light / Dark / System with a tick on the active one. `public/theme.js` sets the class before first paint (a file, not inline: the content security policy blocks inline scripts). "System" follows `prefers-color-scheme` live. Signed in, a choice is saved to `profiles.theme` (`PATCH /me`) and other devices take it at their next sign-in; a choice made while signed out wins and is saved at sign-in (`ch-theme-sync` records that device and account agree).

## Public shell (`layouts/shell/`)
- **Header**: logo · one search (category scope, university scope from 1280 px, suggestions in four groups: listings, course codes, categories, universities, from existing endpoints after 250 ms and two characters; ↑ ↓ Enter Esc; Enter always searches Browse, even when suggestions failed) · language · theme · saved items · cart (count; opens the mini-cart) · notifications · account menu. The first row is sticky; the second row ("All categories" mega-menu, Browse, Jobs, Universities, Sell) scrolls away with the page, so the header gets shorter without resizing anything; once scrolled it lifts (shadow, blur). Below 1024 px search gets its own row and the second row is replaced by the tab bar.
- **Mega-menu**: parents on the left, the hovered or focused parent's children on the right; ↓ opens, → goes into the children, ← back, Esc closes. Empty and failed category lists have their own states.
- **Mini-cart**: a right sheet, one group per seller (each is its own order), quantity, remove with an Undo row inside the sheet, subtotal, "Go to checkout" (the cart page).
- **Tab bar** (below 1024 px): Home · Categories (full-screen category sheet) · Sell · Messages (unread count) · Account, above the home indicator. Guests asking for Sell, Messages, Account, the cart or saved items are sent to log in and come back (`next=`).
- **Account-type badge** (`AccountTypeBadge`): the signed-in account's type in its own skin, in the header (from 768 px), the console sidebar and header, the account menu and the profile; it replaces the workspace switcher.
- **Footer**: three true statements (couriers and shops NID-checked; you choose the courier and see each fee first; built for students and teachers of Bangladeshi universities and medical colleges), links, language and theme.

## Home
Compact hero with keyword + university search, then the sticky category chip bar, quick filters (new / used, university, district) and one section per category from `GET /listings/by-category`: title, count, "See all" (to Browse with the same filters), cards in a swipeable row on phones and four columns on wider screens. Chip and filters live in the URL (`/?cat=slug&new_or_used=used…`), so a view can be shared. "All" shows child categories (a parent only for listings filed directly on it); a parent chip shows its children. Empty categories show no section. Listings without a category appear in a "latest" row only when no section exists. With no listings at all: "Be the first to list a book" and a Sell button. Never demo data.

## Admin keyboard shortcuts
`/` filter box · `j`/`k` rows · Enter open · `g` then a letter opens a page · `?` lists them all and can switch them off (kept in `ch-shortcuts`). Ignored while typing or with a dialog open.

## Motion
One language, in `src/lib/motion.ts`: durations `instant` 120 ms (press, hover, icon nudge) · `quick` 200 ms (popups, chips, toasts) · `standard` 320 ms (sheets, route change, tab indicator) · `slow` 500 ms (counters, celebrations); curves `standard` `cubic-bezier(0.2,0,0,1)` (moving), `enter` `(0.05,0.7,0.1,1)` (arriving), `exit` `(0.3,0,0.8,0.15)` (leaving, ¾ of the time), and a spring (stiffness 420, damping 32) for movement between two places. Tailwind has the same names (`duration-quick`, `ease-enter` …).

Rules: movement shows where something came from or went; nothing blocks input; only `transform` and `opacity` animate (an accordion opens at once and its text fades in); one orchestrated moment per page, not a fade on every section.

**framer-motion stays out of the first load.** The main bundle was 214.8 kB gz of the 250 kB budget before Phase 17 and framer-motion is ~33 kB gz, so everything on the first screen (header, sheets, tabs, popovers, badges) animates with CSS: the "CSS twins" block at the end of `index.css` (`anim-fade`, `anim-pop`, `anim-bump`, the sheet keyframes) copies the values of `motion.ts`. Lazy chunks (toasts, pages loaded later) use framer-motion through `useMotion().v(variant)`, never a variant directly. Change a timing in both places. `cd frontend && npm run budget` (after a build) fails above 250 kB gz.

Reduced motion: `prefers-reduced-motion` or Profile → **Reduce effects** (`lib/effects.ts`, `html[data-effects=off]`) makes every CSS animation and transition instant (global rule in `index.css`) and every `useMotion()` variant an instant change without movement; a bottom sheet then has no drag, only its close button. `CursorFX` (a light, a dot and a ring) and `TiltCard` run only with a mouse, without reduced motion and with the setting on. Page changes fade in with CSS.

## Wishlist and cart
Heart on every card and listing; cart grouped by seller (one order per seller, reusing checkout). Changes show at once and roll back with a message if the server refuses (`lib/saved.ts`).

## Offline and install (PWA)
`vite-plugin-pwa` precaches the app shell and everyday fonts (not the role consoles). Only the public reference data (`/areas`, `/institutions`, `/categories`) is cached at run time, stale-while-revalidate; no response that depends on the signed-in user is ever stored. A new version is offered, never forced. The install offer is shown once per device. `public/push-sw.js` (push) is imported by the generated worker.

## Screens
Guests (Phase 15) see the same public pages with a dismissible join offer (a floating card since Phase 17, so its late arrival moves nothing), a login prompt on buy / cart / save / message, and a gate card where a job's full text would be: the faded lines there are shapes only. Public: Home, Browse (category chips; filters: type, category, condition, university, district, price, sort), Universities, Listing detail + checkout, Jobs board/detail, Terms and Privacy (placeholders until the legal text exists). Auth: Join chooser (`/join`: three stall-sign cards, one entrance rise, none under reduced motion), Register per type (`/register`, `/delivery/register`, `/shop/register`: shared method and code steps, each type's own fields and copy), Login per type (`/login`, `/delivery/login`, `/shop/login`, `/admin/login`, each linking the other types' sign-in: "Are you a delivery man? Log in here"; a toast names the account this browser was signed out of), Forgot password and Recovery (`?type=`), Change password. Onboarding (`/delivery/onboarding`, `/shop/onboarding`): a numbered tracker (account verified → NID sent / waiting / rejected → admin approval → rules, for couriers) with the NID form in place. User: dashboard, orders + detail, cart, saved items, sell, my posts, post a job, contracts, messages, wallet, profile, notification and security settings. Other account types reach only messages, profile, wallet and settings under `/app`; buying, the cart and jobs show "This needs a student / teacher account". Delivery: dashboard, requests, my deliveries, earnings, rules. Shop: order queue, all orders, listings, sell. Admin: dashboard, NID queue, recovery, applications, payments, payouts, refunds, reconciliation, orders, users, reports, disputes, delivery rules, audit log, create admin.
