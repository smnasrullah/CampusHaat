# Phase 8 — UI/UX polish, accessibility, performance, PWA
**Model:** Sonnet 5.5 (Haiku 5.5 for bn/en copy review sub-task)
**Install first:** `frontend-design` skill (anthropics/skills)

## Role
Product designer + front-end engineer.

## Goal
Fix every bug in `docs/BOOTSTRAP-REPORT.md`, then make each role's UI feel purpose-built and fast.

## Technology
React 19, Tailwind, framer-motion, TanStack Query, Lighthouse, axe-core, vite-plugin-pwa.

## Instructions
1. Fix all UI bugs from the Phase 0 report first. Re-screenshot.
2. Use the `frontend-design` skill: refine each role's skin (user = friendly marketplace, shop = catalogue/queue, delivery = big one-handed controls + map-free, admin = dense tables with keyboard shortcuts). Keep tokens in `index.css`; do not hard-code colours.
3. Cursor effects: tune to feel smooth at 60 fps (use `requestAnimationFrame`, `will-change`, no layout thrash); verify they are off for touch and reduced-motion; add a "reduce effects" switch in profile settings.
4. States: every list has skeleton, empty (with next action) and error (with retry) states. Optimistic updates for wishlist/cart.
5. A11y: run axe on every page; keyboard path through checkout and order screens; focus trap + Esc in modals; ARIA live region for toasts; contrast AA in both themes and both languages.
6. i18n: write a script that fails if `en.json` and `bn.json` keys differ or a `t('…')` key is missing; ask Haiku to review Bangla wording for natural tone (student-friendly, not machine-translated); numerals and taka formatting; date format.
7. Performance: route-level code splitting (admin/delivery/shop already lazy), image lazy-loading, preconnect, bundle analysis (target main chunk < 250 kB gz — it is ~237 kB now, keep it); Lighthouse mobile ≥ 90 on Home, Browse, Listing.
8. PWA: install prompt, offline shell, cached reference data (universities, districts).

## Done when
axe: 0 serious/critical; Lighthouse numbers pasted; before/after screenshots at 390px and 1280px for all four roles in both themes and languages.
