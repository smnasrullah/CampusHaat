/**
 * The four consoles, light and dark, on a desktop and on a 360 px phone, in Bangla (the default language).
 * Anything that changes from run to run (counts, other specs' data) is answered by the browser with fixed, empty
 * values, so a failure means the look changed. Run with `npm run visual:docker`.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { tr } from '../support/i18n.ts';

test.skip(!process.env.E2E_BROWSER_WS, 'screenshots are only comparable from the Playwright Linux image: npm run visual:docker');

const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 360, height: 780 } };

async function stub(page: Page, answers: Record<string, unknown>) {
  const all = { '/notifications': [], '/conversations/unread': { messages: 0 }, '/cart': [], ...answers };
  for (const [path, body] of Object.entries(all)) {
    await page.route((url) => url.pathname === `/api/v1${path}`, (route) => route.fulfill({ json: body }));
  }
}

async function shoot(page: Page, name: string, path: string, ready: string) {
  for (const [size, viewport] of Object.entries(SIZES)) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: ready })).toBeVisible();
      await expect(page.locator('.skeleton')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      // masked: the year in the footer and the generated admin name in the sidebar
      await expect.soft(page).toHaveScreenshot(`${name}-${size}-${scheme}.png`, { mask: [page.locator('footer'), page.locator('aside p.truncate')] });
    }
  }
}

/** The same name on every run: it is on the screen. */
const person = (fullName: string) => ({ lang: null, fullName });

test('user console', async ({ actors }) => {
  const user = await actors.verified('Visual', person('Visual Student'));
  await stub(user.page, {});
  await shoot(user.page, 'user', '/app', tr('bn', 'user.hello', { name: 'Visual' }));
});

test('shop console', async ({ actors }) => {
  const shop = await actors.shopkeeper('Visual', person('Visual Shopkeeper'));
  await stub(shop.page, { '/shop/queue': { orders: [], accept_within_minutes: 60 } });
  await shoot(shop.page, 'shop', '/shop', tr('bn', 'shop.console'));
});

test('delivery console', async ({ actors }) => {
  const courier = await actors.courier('Visual', ['Dhaka'], person('Visual Courier'));
  await stub(courier.page, {
    '/delivery/me': { available: true, rating: 0, completed_count: 0, vehicle: 'motorbike', service_area_ids: [], rules_version_ack: 0, rules_version_current: 0 },
    '/delivery/requests': [],
    '/delivery/my-jobs': [],
  });
  await shoot(courier.page, 'delivery', '/delivery', tr('bn', 'delivery.console'));
});

test('admin console', async ({ actors }) => {
  const admin = await actors.adminPage({ lang: null });
  const stats = ['users', 'kyc_pending', 'role_applications_pending', 'orders_total', 'orders_active', 'payments_to_verify', 'payouts_pending', 'reports_open', 'recovery_pending', 'refunds_pending', 'contract_disputes'];
  await stub(admin.page, { '/admin/stats': Object.fromEntries(stats.map((k) => [k, 0])) });
  await shoot(admin.page, 'admin', '/admin', tr('bn', 'admin.console'));
});
