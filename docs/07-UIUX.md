# UI / UX design system

## Principles
Mobile-first (Bangladesh traffic is mostly phones, 360 px is the floor) · 44 px touch targets · Bangla-first typography (Hind Siliguri) with Inter for Latin · WCAG AA contrast in both themes · motion answers an action and is off under `prefers-reduced-motion`, on touch (pointer effects) and with the "reduce effects" switch · every list has loading, empty and error states · one primary action per screen.

## Tokens
Colours, radius, control height and table density are CSS variables in `frontend/src/index.css`; Tailwind maps to them. No colours in components. `src/lib/contrast.test.ts` fails if a text pair drops below 4.5:1 (3:1 for field borders and rating stars) in any theme and skin: change tokens, then run `npm test`.

Dark mode = `.dark` class (system / light / dark, `ch-theme`), chosen from a menu (see Theme). Language = i18next, `bn` default (`ch-lang`); English is loaded only when chosen. Numbers, taka and dates go through `num`, `rating`, `taka`, `dateFmt`, `dayFmt` (`src/i18n`): Bangla digits in Bangla, `৳1,450` without paisa unless there is some, dates in `Asia/Dhaka`.

## Per-role skins (`html[data-role=…]`, set by `useRoleSkin`)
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
- `Dropdown` (`ui/Dropdown.tsx`, @floating-ui/react) = a menu of one choice out of a few: opens at its button, flips above when there is no room, stays 8px inside the screen, works inside a modal dialog. `role="menu"` / `menuitemradio`, ↑ ↓ Home End Enter, Esc and outside click close it, focus returns to the button. Next to move onto it: the language switch and the workspace switcher.
- `InstitutionPicker` = combobox over the real list. 30 rows on focus, search after 250 ms, name matches first, grouped Public / Private / Medical / International / Other with the district, Bangla names where known. Loading (skeleton rows), failure (message + Retry) and "no university matches 'x'" are three different states. ↑ ↓ Enter Esc, `aria-activedescendant`.
- `CategoryChips` = "All" + categories, one scrolling row, used by Home and Browse.
- `DataTable` = table on wide screens, one card per row on phones. Rows: Tab once, `j`/`k` or arrows, Enter. The actions column stays pinned to the right.
- `LinkButton` for navigation that looks like a button (never a button inside a link).
- `toast` (`lib/toast.ts`) → `Toaster`: two live regions (polite and assertive) that are always on the page.

## Form errors
A refused field is marked and its message sits under it (`fieldErrors.*`, from the browser rules in `lib/validate.ts` or the server's `validation_error`); the first one is scrolled to and focused. Anything about no field goes into `FormError` (`components/forms.tsx`) next to the submit button, which scrolls itself into view: a server problem shows a selectable, copyable reference id; no connection offers Retry. New passwords show `PasswordMeter`. Today only the sign-up form works this way; other forms show `errorMessage()` (which includes the reference id).

## Theme
Header button shows the current mode's icon and opens Light / Dark / System with a tick on the active one. `public/theme.js` sets the class before first paint (a file, not inline: the content security policy blocks inline scripts). "System" follows `prefers-color-scheme` live. Signed in, a choice is saved to `profiles.theme` (`PATCH /me`) and other devices take it at their next sign-in; a choice made while signed out wins and is saved at sign-in (`ch-theme-sync` records that device and account agree).

## Home
Compact hero with keyword + university search, then the sticky category chip bar, quick filters (new / used, university, district) and one section per category from `GET /listings/by-category`: title, count, "See all" (to Browse with the same filters), cards in a swipeable row on phones and four columns on wider screens. Chip and filters live in the URL (`/?cat=slug&new_or_used=used…`), so a view can be shared. "All" shows child categories (a parent only for listings filed directly on it); a parent chip shows its children. Empty categories show no section. Listings without a category appear in a "latest" row only when no section exists. With no listings at all: "Be the first to list a book" and a Sell button. Never demo data.

## Admin keyboard shortcuts
`/` filter box · `j`/`k` rows · Enter open · `g` then a letter opens a page · `?` lists them all and can switch them off (kept in `ch-shortcuts`). Ignored while typing or with a dialog open.

## Pointer effects and motion (`components/fx`)
`CursorFX` moves a light, a dot and a ring with `transform` only, once per frame, and stops the frame loop when still. `TiltCard` tilts and lights a card under the mouse. Page changes fade in with CSS. All of it follows `lib/effects.ts`: not for touch, not under reduced motion, not with Profile → **Reduce effects** (`ch-effects`, also sets `html[data-effects=off]`).

## Wishlist and cart
Heart on every card and listing; cart grouped by seller (one order per seller, reusing checkout). Changes show at once and roll back with a message if the server refuses (`lib/saved.ts`).

## Offline and install (PWA)
`vite-plugin-pwa` precaches the app shell and everyday fonts (not the role consoles). Only the public reference data (`/areas`, `/institutions`, `/categories`) is cached at run time, stale-while-revalidate; no response that depends on the signed-in user is ever stored. A new version is offered, never forced. The install offer is shown once per device. `public/push-sw.js` (push) is imported by the generated worker.

## Screens
Guests (Phase 15) see the same public pages with a dismissible join banner, a login prompt on buy / cart / save / message, and a gate card where a job's full text would be: the faded lines there are shapes only. Public: Home, Browse (category chips; filters: type, category, condition, university, district, price, sort), Universities, Listing detail + checkout, Jobs board/detail, Terms and Privacy (placeholders until the legal text exists). Auth: Register, Login, Forgot password, Change password, Recovery. User: dashboard, orders + detail, cart, saved items, sell, my posts, post a job, contracts, messages, wallet, NID, profile, notification and security settings, apply delivery/shop. Delivery: dashboard, requests, my deliveries, earnings, rules. Shop: order queue, all orders, listings, sell. Admin: dashboard, NID queue, recovery, applications, payments, payouts, refunds, reconciliation, orders, users, reports, disputes, delivery rules, audit log, create admin.
