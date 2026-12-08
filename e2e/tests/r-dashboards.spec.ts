/**
 * Phase 19-4 in real browsers: the four consoles' overviews (numbers from the API, no demo rows), the sidebar with its badges,
 * the Ctrl/⌘ K palette, the NID split view with j / k / a / r, axe on each screen, and no sideways scroll on a phone.
 * E2E_SHOTS=<folder> also saves screenshots at 390 / 768 / 1280 px, bn / en, light / dark.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { json, type Account } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test, type Actors } from '../support/fixtures.ts';
import { t, tr, type Lang } from '../support/i18n.ts';

const AXE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/node_modules/axe-core/axe.min.js');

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
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** A seller with a real listing, a buyer who ordered it, and a courier applicant whose NID waits for the admin. */
async function activity(actors: Actors, lang: Lang = 'en', options: object = {}) {
  const seller = await actors.user('Seller', { lang, ...options });
  const listing = await seller.api.createListing({ title: `Dash Atlas ${tag()}` });
  const buyer = await actors.user('Buyer', { lang, ...options });
  await buyer.api.placeOrder(listing.id);
  const applicant = await actors.applicant('delivery', 'Waiting', ['Dhaka'], { lang, ...options });
  await json(applicant.api.submitKyc(applicant.fullName));
  return { seller, buyer, applicant, listing };
}

test('a student overview: real counts, a next step, and the palette takes keys', async ({ actors }) => {
  const { seller, buyer } = await activity(actors);
  // the seller has an order waiting for an answer
  await seller.page.goto('/app');
  await expect(seller.page.getByRole('heading', { level: 1 })).toContainText(seller.fullName.split(' ')[0]);
  await expect(seller.page.getByText(t('dash.user.nextAccept', { n: 1 }))).toBeVisible();
  await expect(seller.page.getByText(t('dash.user.kpiActive')).first()).toBeVisible();
  expect(await axe(seller.page), 'student overview').toEqual([]);
  // the buyer sees the same order as theirs, in progress
  await buyer.page.goto('/app');
  await expect(buyer.page.getByText(t('dash.user.buying')).first()).toBeVisible();
  // Ctrl K: type, Enter, arrive
  await seller.page.keyboard.press('Control+K');
  const palette = seller.page.getByRole('dialog', { name: t('palette.title') });
  await palette.getByRole('combobox').fill(t('nav.wishlist'));
  await seller.page.keyboard.press('Enter');
  await expect(seller.page).toHaveURL(/\/app\/wishlist$/);
});

test('the admin console: badges count what waits, the NID split view takes j / k / a / r and asks before approving', async ({ actors }) => {
  const { applicant } = await activity(actors);
  const admin = await actors.adminPage();
  await admin.page.goto('/admin');
  const side = admin.page.getByRole('navigation', { name: t('admin.console') });
  await expect(side.getByRole('link', { name: new RegExp(t('nav.kyc')) }).getByText(/\d/).first()).toBeVisible();
  await expect(admin.page.getByText(t('dash.admin.kpiKyc'))).toBeVisible();
  expect(await axe(admin.page), 'admin overview').toEqual([]);

  // the sidebar collapses to icons and stays that way after a reload
  await admin.page.getByRole('button', { name: t('nav.collapse') }).click();
  await admin.page.reload();
  await expect(admin.page.getByRole('button', { name: t('nav.expand') })).toBeVisible();
  await admin.page.getByRole('button', { name: t('nav.expand') }).click();

  await admin.page.goto('/admin/kyc');
  const item = admin.page.getByRole('list', { name: t('admin.kycQueue') }).getByRole('button', { name: new RegExp(applicant.fullName) });
  await item.click();
  const review = admin.page.locator('[data-kyc-review]');
  await expect(review.getByRole('img', { name: t('kyc.front') })).toHaveAttribute('src', /^blob:/);
  expect(await axe(admin.page), 'NID split view').toEqual([]);
  await admin.page.keyboard.press('r');
  await expect(admin.page.getByRole('textbox', { name: new RegExp(t('admin.rejectReason')) })).toBeFocused();
  await admin.page.keyboard.press('Escape');
  await review.click({ position: { x: 4, y: 4 } }); // focus leaves the box
  await admin.page.keyboard.press('a');
  const ask = admin.page.getByRole('dialog', { name: tr('en', 'admin.kycApproveAsk', { name: applicant.fullName }) });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: t('common.cancel') }).click();
  await expect(item).toBeVisible(); // asked, not approved
});

test('delivery and shop overviews: the numbers are theirs, big targets, nothing scrolls sideways at 360 px in Bangla', async ({ actors }) => {
  const phone = { viewport: { width: 360, height: 780 }, lang: 'bn' as Lang };
  const courier = await actors.courier('Rider', ['Dhaka'], phone);
  const shop = await actors.shopkeeper('Counter', phone);
  await courier.page.goto('/delivery');
  await expect(courier.page.getByRole('switch')).toBeVisible();
  await expect(courier.page.getByRole('region', { name: tr('bn', 'dash.delivery.account') })).toBeVisible();
  expect(await sideways(courier.page), 'delivery 360').toBeLessThanOrEqual(0);
  const bar = courier.page.getByRole('navigation', { name: tr('bn', 'nav.quick') });
  for (const link of await bar.getByRole('link').all()) expect((await link.boundingBox())!.height, 'delivery bar target').toBeGreaterThanOrEqual(56);
  await shop.page.goto('/shop');
  await expect(shop.page.getByRole('main').getByText(tr('bn', 'dash.shop.kpiNew'), { exact: true })).toBeVisible(); // the menu has the same words
  expect(await sideways(shop.page), 'shop 360').toBeLessThanOrEqual(0);
});

test('screenshots of the four consoles, no console errors, nothing scrolls sideways', async ({ actors }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(40 * 60_000);
  const { seller, buyer, applicant } = await activity(actors);
  const courier = await actors.courier('Tanvir');
  const shopper = await actors.shopkeeper('Rafi');
  const listing = await shopper.api.createListing({ title: `Dash Counter ${tag()}`, quantity: 2 });
  await buyer.api.placeOrder(listing.id);
  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const errors: string[] = [];
        const open = async (who?: Account) => {
          const g = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
          g.page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} @ ${g.page.url()}`); });
          g.page.on('pageerror', (e) => errors.push(String(e)));
          if (who) await g.api.login(who);
          return g.page;
        };
        const shot = async (page: Page, name: string, url: string, ready: () => ReturnType<Page['locator']>) => {
          await page.goto(url);
          await page.waitForLoadState('networkidle');
          await expect(ready().first(), name).toBeVisible();
          // charts load when they near the screen: walk down the page so every one is drawn before the picture
          await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); });
          await page.waitForTimeout(600);
          expect(await sideways(page), `${name} ${width}`).toBeLessThanOrEqual(0);
          await page.screenshot({ path: `${folder}/${name}-${width}-${lang}-${scheme}.png`, fullPage: true });
        };
        const u = await open(seller);
        await shot(u, 'user', '/app', () => u.getByText(tr(lang, 'dash.user.kpiActive')));
        const s = await open(shopper);
        await shot(s, 'shop', '/shop', () => s.getByText(tr(lang, 'dash.shop.kpiNew'), { exact: true }));
        const d = await open(courier);
        await shot(d, 'delivery', '/delivery', () => d.getByText(tr(lang, 'dash.delivery.account')));
        const admin = await actors.adminPage({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
        admin.page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} @ ${admin.page.url()}`); });
        await shot(admin.page, 'admin', '/admin', () => admin.page.getByText(tr(lang, 'dash.admin.kpiKyc')));
        await shot(admin.page, 'admin-kyc', '/admin/kyc', () => admin.page.getByRole('list', { name: tr(lang, 'admin.kycQueue') }).getByText(applicant.fullName));
        await shot(admin.page, 'admin-audit', '/admin/audit', () => admin.page.getByRole('form', { name: tr(lang, 'dash.audit.filters') }));
        expect(errors, `${width} ${lang} ${scheme}`).toEqual([]);
      }
    }
  }
});
