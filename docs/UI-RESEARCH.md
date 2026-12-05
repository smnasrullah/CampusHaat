# UI research for Phase 17 (storefront)

What the big marketplaces and design systems do, why it works, and what CampusHaat does instead for Bangladeshi
students and teachers. We learn **patterns** only. No layout, logo, icon, illustration, photo, copy or colour palette
is copied from any of the sites below.

## How this was researched (5 December 2026)

- **Screenshots** with Playwright (Edge), desktop 1440×900 and phone 390×844, top of the home page and after one
  scroll: Amazon, Daraz, Flipkart, AliExpress. They were kept out of the repository (third-party content).
  Etsy, eBay and Shopee refused the automated browser ("access restricted", error page). AliExpress showed a robot check
  after the first scroll. For those four sites, the notes below come from published UX research and the design-system
  documentation, not from our own screenshots.
- **Published research**: Baymard Institute's free articles on product lists, filtering and product pages. Design
  systems: Material 3 (motion), Apple HIG, Shopify Polaris, Vercel Geist.
- **Our own baseline**: `docs/phase-08-screenshots/after/` (Lighthouse mobile 90 / 91 / 92 on Home / Browse / Listing).

## What we saw

- **Daraz** (desktop and phone): an orange bar with search, cart and login. A large promotional banner (brand logos,
  "up to 60% off"), a QR "download the app" box, then a "flash sale" row with struck-through prices and percentages.
  On a phone the same page shrinks into a long, very dense grid (5 products per row in the category strip).
  Bangla headings mix with English product names.
- **Amazon**: a dark header with delivery location, a category scope in front of the search box, account and cart. A
  first-visit popover about the delivery country covers the navigation. Big seasonal tiles, then a horizontal row with
  arrow buttons and prices with cents set small. On the phone the hero tile fills the whole first screen.
- **Flipkart**: a category icon row under the search. A login modal blocks the page on first load, before anything is
  shown. Banners are promotional ("min. 70% off").
- **AliExpress**: a category bar, an SEO text block above the fold, and a robot check after scrolling.

Common thread: the first screen is spent on **promotion** (discounts, brand days, app downloads), and **interruption**
(popovers, a login wall, a robot check) is accepted. CampusHaat has no discounts to sell and must never invent any, so
the first screen goes to finding things and to trust instead.

## Pattern table

| Area | Pattern seen | Why it works | CampusHaat does it better (student context) |
|---|---|---|---|
| Header / search | Search is the widest thing in the header; a category scope in front of it (Amazon); a cart count | Shoppers who know what they want go straight to search | One search with **two scopes, category and university**, because "the book for my course at my university" is the most common question. Debounced suggestions in three groups (listings, categories, universities). No voice search. The header shrinks on scroll. |
| Category navigation | Icon row (Flipkart), "All" menu (Amazon), left rail (AliExpress) | Browsing without a query | **Category tiles** with consistent line icons on Home; a **mega-menu** (left list, right panel of subcategories) from "All categories", by keyboard too; a **full-screen sheet** on phones. Categories come from the API (`/categories`); none are made up. |
| Hero / banner | Rotating promotional banners, discount badges | Sells campaigns | We have no campaigns. The hero says what CampusHaat is, offers three real actions (Browse books, Sell yours, Find a job) and shows **live counts from the API**. If a count is 0 or unknown, it is hidden, not faked. The banner never changes size, so it causes no layout shift. |
| Deal rows | "Flash sale" rows, countdown timers, struck-through prices, "% off" | Urgency | **Not used.** We have no discounts and the rules forbid fake urgency. Instead: "New near your university" (from the member's own university and district) and one row per category. |
| Product card | Photo, title, price, sometimes rating and "sold" count | Fast comparison | 4:5 photo with lazy loading and blur-up, **condition** badge (new / like new / good / fair: second-hand matters to students), the **price tag** that is CampusHaat's own mark, a 2-line title, **university and district** (pickup is often on the same campus), the seller's real rating. No "sold" count. |
| Filters | Left sidebar on desktop; on phones a separate screen (Baymard: 78% of mobile sites are "mediocre or worse" here; 28% of sites show no overview of the filters applied) | Narrowing a long list | Sidebar on desktop; a **bottom sheet** on phones with a sticky **"Show {n} results"** button. **Active-filter chips** you can remove. The "Filter & sort" button stays visible while scrolling. Filters match what the card shows (condition, university, district, price), as Baymard recommends. |
| Product page | Gallery, buy box, seller block, tabs, related items | Decision in one place | **Sticky buy box** (desktop) and **sticky bottom buy bar** (phone). A delivery vs pickup choice that **explains the courier-offer flow** before the purchase. A seller card with first name, rating, university and an NID-verified badge. **Tabs: Details · Seller reviews · Ask the seller** (see the Phase 17 decisions). On a phone the content stays on the page; Baymard reports that sub-pages inside the product page get overlooked. |
| Trust | Brand guarantees, return policies | Lowers risk | Facts that are true for us: every member passed an **NID check**; the buyer **chooses the courier** and sees each fee first; **students and teachers only**. |
| Mobile navigation | Bottom tab bar (shopping apps); hamburger menus (websites) | One-thumb use | **Bottom tab bar**: Home · Categories · Sell · Messages · Account, with a raised Sell button and an animated indicator, plus safe-area padding. |
| Micro-interactions | Heart toggles, add-to-cart feedback | Confirms the action | A heart "burst" on save; the cart badge bumps; a slide-over mini-cart. Each one answers an action and is off under reduced motion. |
| Loading | Skeletons (most), spinners (some) | Perceived speed | Skeletons shaped like the real content for every list (`QueryState` already does this), cross-fading into the content without a layout jump. |
| Interruptions | First-visit popovers, login walls, robot checks | Data capture | **None on arrival.** Guests browse freely (Phase 15). Login is asked for only at Buy / Save / Message, and you come back to the same page. |

## From the design systems

- **Material 3 motion**: separate easing for elements entering (decelerate), leaving (accelerate) and moving
  (emphasized); durations scale with the distance travelled. We use four durations and three curves (below). The
  third-party copies of the M3 values do not agree with each other, so ours are set by us and named by role, not
  claimed to be M3's.
- **Apple HIG**: motion supports the action and respects reduced motion; 44 pt touch targets (we already use 44 px).
- **Polaris**: one design language for a dense admin. That supports keeping our quiet, tight admin skin.
- **Geist**: depth comes from a hairline ring plus a soft shadow, not from heavy borders. We use the same idea in the
  elevation tokens.

## What this means for CampusHaat

1. Spend the first screen on **finding** (search with a university scope, categories) and **trust** (real counts, NID
   check), not on promotion.
2. Show what students compare on: **condition, university/district, price, seller rating**.
3. **No fake urgency.** No timers, no "sold" counts, no struck-through prices, no invented reviews or Q&A.
4. Keep the **haat stall** identity (green awning, amber price tag): it is original and nobody else uses it.
5. Phones first: bottom tab bar, bottom-sheet filters, sticky buy bar, 360 px floor, Bangla text 30% longer.

## Sources
- Baymard, "Product list and filtering" (current state): https://baymard.com/blog/current-state-product-list-and-filtering
- Baymard, "Ecommerce filter UI best practices": https://baymard.com/blog/ecommerce-filter-ui
- Baymard, mobile filtering benchmark: https://baymard.com/mcommerce-usability/benchmark/mobile-page-types/filtering-options
- Baymard, "Have filters for list item info": https://baymard.com/research-articles/have-filters-for-list-item-info
- Baymard, "Current state of product page UX": https://baymard.com/blog/current-state-ecommerce-product-page-ux
- Baymard, mobile commerce design: https://baymard.com/blog/mobile-commerce-design
- Material motion (duration and easing), M1 reference: https://m1.material.io/motion/duration-easing.html
- Carbon motion overview: https://carbondesignsystem.com/elements/motion/overview/
- Shopify Polaris foundations: https://polaris.shopify.com/foundations
- Vercel design: https://vercel.com/design.md
