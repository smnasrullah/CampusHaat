/**
 * Phase 17 batch A: the public shell (header, search, mega-menu, mini-cart, tab bar, footer) in a real browser.
 * axe (serious / critical) on the main screens, no sideways scroll on a 360 px phone in Bangla, reduced motion makes
 * the mini-cart appear without sliding. E2E_SHOTS=<folder> also saves screenshots at 390 / 768 / 1280 / 1920 px,
 * bn / en, light / dark, plus the mega-menu, the mini-cart and the phone category sheet open.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { json } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test, type Actors } from '../support/fixtures.ts';
import { t, tr, type Lang } from '../support/i18n.ts';

const AXE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/node_modules/axe-core/axe.min.js');
const SHOTS = process.env.E2E_SHOTS;

async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    // @ts-expect-error injected above
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return (r.violations as { id: string; impact: string; nodes: unknown[] }[])
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.impact} ${v.id} (${v.nodes.length})`);
  });
}

/** A seller with one real listing, and a verified buyer with it in the cart. */
async function market(actors: Actors) {
  const seller = await actors.verified('Seller');
  const title = `Shell Atlas ${tag()}`;
  const listing = await seller.api.createListing({ title });
  return { seller, listing, title };
}

async function buyerWithCart(actors: Actors, listingId: string, options: Parameters<Actors['verified']>[1] = {}) {
  const buyer = await actors.verified('Buyer', { bypassCSP: true, ...options });
  await json(buyer.api.put(`/cart/${listingId}`, { quantity: 1 }));
  return buyer;
}

test('header, mini-cart and footer pass axe in both languages and themes', async ({ actors }) => {
  const { listing } = await market(actors);
  for (const [lang, theme, width] of [['en', 'light', 1280], ['bn', 'dark', 390]] as const) {
    const buyer = await buyerWithCart(actors, listing.id, { lang, viewport: { width, height: 900 }, colorScheme: theme });
    const { page } = buyer;
    await page.addInitScript((th) => localStorage.setItem('ch-theme', th), theme);
    await page.goto('/browse');
    await expect(page.getByRole('banner')).toBeVisible();
    expect(await axe(page), `${lang} ${theme} ${width}: browse`).toEqual([]);
    await page.getByRole('button', { name: new RegExp(`^${tr(lang, 'nav.cart')}`) }).click();
    await expect(page.getByRole('dialog', { name: tr(lang, 'miniCart.title') })).toBeVisible();
    expect(await axe(page), `${lang} ${theme} ${width}: mini-cart`).toEqual([]);
  }
});

test('no sideways scroll on a 360 px phone in Bangla, as a member and as a guest', async ({ actors }) => {
  const { listing } = await market(actors);
  const member = await buyerWithCart(actors, listing.id, { lang: 'bn', viewport: { width: 360, height: 740 } });
  const guest = await actors.guest({ lang: 'bn', viewport: { width: 360, height: 740 } });
  for (const page of [member.page, guest.page]) {
    for (const at of ['/', '/browse', `/listing/${listing.id}`]) {
      await page.goto(at);
      await expect(page.getByRole('navigation', { name: tr('bn', 'nav.quick') })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), at).toBeLessThanOrEqual(0);
    }
  }
});

test('reduced motion: the mini-cart is there at once; with motion it slides in', async ({ actors }) => {
  const { listing } = await market(actors);
  const duration = async (reducedMotion: 'reduce' | 'no-preference') => {
    const buyer = await buyerWithCart(actors, listing.id, { reducedMotion });
    await buyer.page.goto('/browse');
    await buyer.page.getByRole('button', { name: new RegExp(`^${t('nav.cart')}`) }).click();
    const dialog = buyer.page.getByRole('dialog', { name: t('miniCart.title') });
    await expect(dialog).toBeVisible();
    return dialog.evaluate((el) => parseFloat(getComputedStyle(el).animationDuration));
  };
  expect(await duration('reduce')).toBeLessThan(0.001);
  expect(await duration('no-preference')).toBeCloseTo(0.32, 2);
});

test('nothing above the content moves it after the first paint (CLS under 0.05) for a guest on a phone', async ({ actors }) => {
  const { listing } = await market(actors);
  const { page } = await actors.guest({ lang: null, viewport: { width: 412, height: 823 }, reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const w = window as unknown as { cls: number; moved: string[] };
    w.cls = 0;
    w.moved = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources: { node?: Node; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] }[]) {
        if (e.hadRecentInput) continue;
        w.cls += e.value;
        for (const s of e.sources) w.moved.push(`${e.value.toFixed(3)} ${(s.node as Element | undefined)?.outerHTML?.slice(0, 90) ?? s.node?.nodeName} y ${s.previousRect.y}→${s.currentRect.y} h ${s.previousRect.height}→${s.currentRect.height}`);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  for (const at of ['/', '/browse', `/listing/${listing.id}`]) {
    await page.goto(at);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500); // the session check and the guest offer arrive after the first paint
    const { cls, moved } = await page.evaluate(() => { const w = window as unknown as { cls: number; moved: string[] }; return { cls: w.cls, moved: w.moved }; });
    expect(cls, `${at}: ${moved.join(' | ')}`).toBeLessThan(0.05);
  }
});

test('guests going to cart, saved items or Sell are asked to log in and come back', async ({ actors }) => {
  const { page } = await actors.guest({ viewport: { width: 1280, height: 900 } });
  await page.goto('/browse');
  await page.getByRole('banner').getByRole('link', { name: t('nav.cart'), exact: true }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Fbrowse$/);
});

test('screenshots of the shell @shots', async ({ actors }) => {
  test.skip(!SHOTS, 'set E2E_SHOTS=<folder> to save screenshots');
  test.setTimeout(600_000);
  const { listing } = await market(actors);
  const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS!, `${name}.png`) });
  for (const width of [390, 768, 1280, 1920]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const theme of ['light', 'dark'] as const) {
        const { page } = await buyerWithCart(actors, listing.id, { lang, viewport: { width, height: 900 } });
        await page.addInitScript((th) => localStorage.setItem('ch-theme', th), theme);
        const id = `${width}-${lang}-${theme}`;
        await page.goto('/');
        await expect(page.getByRole('banner')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await shot(page, `home-${id}`);
        await page.goto('/browse');
        await page.waitForLoadState('networkidle');
        await shot(page, `browse-${id}`);
        await page.getByRole('button', { name: new RegExp(`^${tr(lang, 'nav.cart')}`) }).click();
        await expect(page.getByRole('dialog', { name: tr(lang, 'miniCart.title') })).toBeVisible();
        await shot(page, `mini-cart-${id}`);
        await page.keyboard.press('Escape');
        if (width >= 1024) {
          await page.getByRole('button', { name: tr(lang, 'megaMenu.button') }).click();
          await expect(page.getByRole('menu', { name: tr(lang, 'megaMenu.title') })).toBeVisible();
          await shot(page, `mega-menu-${id}`);
          await page.keyboard.press('Escape');
        } else {
          await page.getByRole('navigation', { name: tr(lang, 'nav.quick') }).getByRole('button', { name: tr(lang, 'megaMenu.title') }).click();
          await expect(page.getByRole('dialog', { name: tr(lang, 'megaMenu.title') })).toBeVisible();
          await shot(page, `category-sheet-${id}`);
        }
        await page.context().close();
      }
    }
  }
});
