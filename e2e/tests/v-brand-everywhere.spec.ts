/**
 * Phase 20, tasks 4 and 5 in real browsers. On every route of every layout (public, sign-in, member, delivery, shop,
 * admin; at a desktop and at a phone width):
 *   - the Arcade logo is on the screen (`data-brand-logo`) and the page never asks for an old logo file;
 *   - the feedback link is in the footer as words, with the configured address, and opens in a new tab.
 * The member menu carries the same link.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { t, type Lang } from '../support/i18n.ts';

const FORM = 'https://forms.gle/LjoZQFhrdVNw5hfCA';
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

/** Names an older logo or icon could have been served under: none may be requested. */
const OLD_LOGO = /\/(logo\.(png|svg|jpe?g|webp)|logo-old|old-logo|icon-(192|512)\.png|logo\/)/i;

const GUEST: string[] = ['/', '/browse', '/universities', '/jobs', '/terms', '/privacy', '/login', '/register', '/join', '/forgot', '/delivery/login', '/delivery/register', '/shop/login', '/shop/register', '/admin/login'];
const MEMBER: string[] = ['/app', '/app/orders', '/app/cart', '/app/wishlist', '/app/sell', '/app/posts', '/app/contracts', '/app/messages', '/app/settings/profile', '/app/wallet', '/app/settings/security'];
const COURIER: string[] = ['/delivery', '/delivery/requests', '/delivery/offers', '/delivery/jobs', '/delivery/history', '/delivery/earnings', '/delivery/rules', '/delivery/profile', '/delivery/availability', '/delivery/status', '/delivery/help'];
const SHOP: string[] = ['/shop', '/shop/orders', '/shop/listings', '/shop/sell'];
const ADMIN: string[] = ['/admin', '/admin/kyc', '/admin/applications', '/admin/payments', '/admin/payouts', '/admin/orders', '/admin/users', '/admin/support', '/admin/rules', '/admin/audit'];

/** The Google Form is never really contacted: its address answers a stub, so the guard and the network stay quiet. */
async function stubForm(context: BrowserContext) {
  await context.route(`${FORM}*`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>form</title>' }));
}

const logo = (page: Page) => page.locator('[data-brand-logo]:visible');
const feedback = (page: Page) => page.getByRole('contentinfo').getByRole('link', { name: /Google Form/ }).first();

for (const [label, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${label}: the new logo and the feedback link are on every route, the old logo is never asked for`, async ({ actors }) => {
    test.setTimeout(15 * 60_000);
    const opts = { viewport, lang: 'en' as Lang };
    const guest = await actors.guest(opts);
    const member = await actors.user('Brand', opts);
    const courier = await actors.courier('Brand', ['Dhaka'], opts);
    const shop = await actors.shopkeeper('Brand', opts);
    const admin = await actors.adminPage(opts);
    const sets: [string, { context: BrowserContext; page: Page }, string[]][] = [
      ['guest', guest, GUEST], ['member', member, MEMBER], ['delivery', courier, COURIER], ['shop', shop, SHOP], ['admin', admin, ADMIN],
    ];

    for (const [who, a, routes] of sets) {
      await stubForm(a.context);
      const asked: string[] = [];
      a.page.on('request', (r) => { if (OLD_LOGO.test(new URL(r.url()).pathname)) asked.push(r.url()); });
      let tabChecked = false;
      for (const path of routes) {
        const name = `${label} ${who} ${path}`;
        await a.page.goto(path);
        await a.page.waitForLoadState('networkidle');
        await expect(logo(a.page).first(), `${name}: logo`).toBeVisible();
        const link = feedback(a.page);
        await link.scrollIntoViewIfNeeded();
        await expect(link, `${name}: feedback link`).toBeVisible();
        await expect(link).toHaveText(t('footer.feedback'));
        await expect(link).toHaveAttribute('href', FORM);
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', /noopener/);
        await expect(link).toHaveAttribute('rel', /noreferrer/);
        if (!tabChecked) { // one real click per layout: the form opens in a new tab and this one stays where it is
          const [tab] = await Promise.all([a.context.waitForEvent('page'), link.click()]);
          await tab.waitForLoadState('domcontentloaded');
          expect(tab.url(), `${name}: new tab`).toBe(FORM);
          await tab.close();
          expect(new URL(a.page.url()).pathname, `${name}: the app tab stays`).toBe(path);
          tabChecked = true;
        }
      }
      expect(asked, `${label} ${who}: requests for an old logo`).toEqual([]);
    }

    // the icons the page head promises exist (the guard would also fail on a 404)
    for (const file of ['/favicon.svg', '/apple-touch-icon.png', '/pwa-192.png', '/pwa-512.png', '/pwa-maskable-512.png', '/og.png']) {
      const r = await guest.context.request.get(file);
      expect(r.status(), file).toBe(200);
    }
  });
}

test('the member menu has the feedback link too', async ({ actors }) => {
  const g = await actors.user('Menu', { viewport: DESKTOP, lang: 'en' });
  await stubForm(g.context);
  await g.page.goto('/app');
  await g.page.getByRole('button', { name: t('nav.account') }).click();
  const menu = g.page.getByRole('dialog', { name: t('nav.account') });
  const link = menu.getByRole('link', { name: /Google Form/ });
  await expect(link).toHaveAttribute('href', FORM);
  await expect(link).toHaveAttribute('target', '_blank');
  const [tab] = await Promise.all([g.context.waitForEvent('page'), link.click()]);
  expect(tab.url()).toBe(FORM);
});
