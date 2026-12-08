/**
 * Phase 23-3: the shop account in a real browser. A shop signs up through the screens, sends the NID and is approved,
 * adds items from a CSV file (a bad row first), puts them on sale, fixes a stock number in place, takes a pickup order
 * from the "new order" notice to the handover with the buyer's code, and sees the sale in its history and insights; a
 * visitor opens its public page. Then every shop page is opened at 390 px. E2E_SHOTS=<folder> also saves the screens at
 * 390 / 768 / 1280, bn / en, light / dark.
 */
import path from 'node:path';
import type { Page } from '@playwright/test';
import { Api, json } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { sendNid, signUpThroughUi } from '../support/flows.ts';
import { t, tr, type Lang } from '../support/i18n.ts';
import { button, expectTimeline, field } from '../support/ui.ts';

const csv = (...rows: string[]) => ({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(`kind,title,condition,price,quantity\n${rows.join('\n')}\n`, 'utf-8') });
const noSideways = async (page: Page, what: string) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${what} scrolls sideways`).toBeLessThanOrEqual(0);

/** Waits until nothing is loading. Charts mount only when near the view, so the page is scrolled through first. */
const settled = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => new Promise<void>((done) => { scrollTo(0, document.body.scrollHeight); requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 0));
};

/** Every shop page, with what shows that it has arrived. */
const shopPages = (item: string, order: { id: string; order_no: string }, title: string): [string, string, (p: Page, l: Lang) => Promise<void>][] => {
  const text = (value: string) => async (p: Page) => { await expect(p.getByText(value).first()).toBeVisible(); };
  const key = (value: string) => async (p: Page, l: Lang) => { await expect(p.getByText(tr(l, value)).first()).toBeVisible(); };
  const h1 = async (p: Page) => { await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); };
  return [
    ['home', '/shop', h1],
    ['orders', '/shop/orders', h1],
    ['order', `/shop/orders/${order.id}`, text(order.order_no)],
    ['history', '/shop/orders/history', text(order.order_no)],
    ['listings', '/shop/listings', text(title)],
    ['import', '/shop/import', key('shop.imp.outTitle')],
    ['categories', '/shop/categories', h1],
    ['inventory', '/shop/inventory', text(title)],
    ['low', '/shop/inventory/low', h1],
    ['stock-history', `/shop/inventory/${item}`, key('shop.inv.reason.import')],
    ['sales', '/shop/insights', key('shop.ins.chart')],
    ['top-items', '/shop/insights/items', text(title)],
    ['customers', '/shop/insights/customers', h1],
    ['profile', '/shop/profile', key('shop.prof.checkedTitle')],
    ['status', '/shop/status', key('shop.prof.step.approval')],
    ['help', '/shop/help', key('shop.help.code.q')],
  ];
};

test('a shop signs up, imports its stock, sells a pickup order at the counter and sees it in its numbers', async ({ actors, admin }) => {
  test.setTimeout(8 * 60_000);

  // ---- sign up and NID through the screens, approval by the admin
  const guest = await actors.guest();
  const page = guest.page;
  const account = await signUpThroughUi(page, `Keeper${tag()} E2E`, null, 'shop');
  await sendNid(page, 'Keeper E2E');
  const api = new Api(page.context().request);
  await api.login(account);
  const shopId = (await json<{ id: string }>(api.get('/me'))).id;
  await admin.approveKyc(shopId);
  await admin.approveApplication(shopId);
  await page.reload();
  await expect(page).toHaveURL(/\/shop$/);

  // ---- items from a file: a bad row is named and nothing is written, then the fixed file goes in
  const atlas = `Anatomy Atlas ${tag()}`;
  const scope = `Stethoscope ${tag()}`;
  await page.goto('/shop/import');
  await page.getByLabel(t('shop.imp.file')).setInputFiles(csv(`book,${atlas},good,450,4`, `instrument,${scope},new,abc,6`));
  await expect(page.getByText(t('shop.imp.row.invalid'))).toBeVisible();
  await expect(page.getByRole('button', { name: /^Import \d/ })).toHaveCount(0);
  await page.getByLabel(t('shop.imp.file')).setInputFiles(csv(`book,${atlas},good,450,4`, `instrument,${scope},new,900,6`));
  await button(page, 'shop.imp.go_other', { n: 2 }).click();
  await expect(page.getByText(t('shop.imp.done', { created: 2, updated: 0 }))).toBeVisible();

  // ---- they arrive paused: put them on sale together
  await page.goto('/shop/listings');
  for (const title of [atlas, scope]) await page.getByRole('checkbox', { name: t('mine.select', { title }) }).check();
  await page.getByRole('group', { name: t('mine.selected', { n: 2 }) }).getByRole('button', { name: t('mine.resume'), exact: true }).click();
  await expect(page.getByText(t('mine.bulkDone', { n: 2 })).first()).toBeVisible();

  // ---- a stock number changed where it stands
  const stock = page.getByRole('spinbutton', { name: t('shop.inv.stockOf', { title: scope }) });
  await stock.fill('8');
  await stock.press('Enter');
  await expect(page.getByText(t('shop.inv.saved', { title: scope, n: 8 })).first()).toBeVisible(); // also read out by the live region

  // ---- a student buys two atlases for pickup
  const mine = await json<{ items: { id: string; title: string }[] }>(api.get('/listings/mine'));
  const item = mine.items.find((x) => x.title === atlas)!.id;
  const buyer = await actors.verified('Buyer');
  await buyer.page.goto(`/listing/${item}`);
  await expect(buyer.page.getByRole('banner').getByText(buyer.fullName.split(' ')[0], { exact: true })).toBeVisible();
  const order = await buyer.api.placeOrder(item, { items: [{ listing_id: item, quantity: 2 }], fulfillment: 'pickup', item_payment_method: 'cash_at_pickup', drop_area_id: null, drop_address: null });

  // ---- the shop is told twice: a new order, and that the atlas is running low
  await page.goto('/app/notifications');
  await expect(page.getByRole('button', { name: t('notice.low_stock', { title: atlas, quantity: 2 }) })).toBeVisible();
  await page.getByRole('button', { name: t('notice.order_new', { order_no: order.order_no }) }).click();
  await expect(page).toHaveURL(new RegExp(`/shop/orders/${order.id}$`));
  await page.goto('/shop/inventory/low');
  await expect(page.getByText(atlas)).toBeVisible();

  // ---- accept, ready, and the buyer's code at the counter
  await page.goto('/shop/orders');
  const card = page.getByRole('listitem').filter({ hasText: order.order_no });
  await button(card, 'shop.q.accept').click();
  await button(page.getByRole('dialog'), 'shop.q.accept').click();
  await button(card, 'shop.q.ready').click();
  await button(page.getByRole('dialog'), 'shop.q.ready').click();
  await expect(button(card, 'shop.q.handover')).toBeVisible();
  const notices = await json<{ payload: { order_no?: string; status?: string } }[]>(buyer.api.get('/notifications'));
  expect(notices).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ order_no: order.order_no, status: 'ready_for_pickup' }) }));
  await buyer.page.goto(`/app/orders/${order.id}`);
  const shownCode = buyer.page.getByRole('region', { name: t('order.counter.buyerTitle') }).getByText(/^\d{4}$/);
  await expect(shownCode).toBeVisible();
  const code = (await shownCode.innerText()).trim();
  await button(card, 'shop.q.handover').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox').fill(code);
  await button(sheet, 'order.counter.confirm').click();
  await expect.poll(async () => (await buyer.api.order(order.id)).status).toBe('completed');
  await buyer.page.reload();
  await expectTimeline(buyer.page, ['placed', 'seller_accepted', 'ready_for_pickup', 'completed']);

  // ---- history, stock history, insights and the CSV downloads say the same
  await page.goto('/shop/orders/history');
  await expect(page.getByText(order.order_no)).toBeVisible();
  await page.goto(`/shop/inventory/${item}`);
  await expect(page.getByText(t('shop.inv.reason.order'))).toBeVisible();
  await expect(page.getByText(t('shop.inv.reason.import'))).toBeVisible();
  await page.goto('/shop/insights');
  await expect(page.getByText('৳900').first()).toBeVisible();
  const download = page.waitForEvent('download');
  await button(page, 'shop.imp.download').click();
  expect((await download).suggestedFilename()).toBe('campushaat-sales-30d.csv');

  // ---- the profile saves, and a visitor sees the public page without the address
  await page.goto('/shop/profile');
  await field(page, 'shop.prof.description').fill('Medical books and instruments.');
  await button(page, 'common.save').click();
  await expect(page.getByText(t('shop.prof.saved')).first()).toBeVisible();
  const visitor = await actors.guest();
  await visitor.page.goto(`/listing/${item}`);
  await visitor.page.getByRole('link', { name: t('listing.viewShop') }).click();
  await expect(visitor.page).toHaveURL(/\/store\/[a-z0-9-]+$/);
  await expect(visitor.page.getByText('Medical books and instruments.')).toBeVisible();
  await expect(visitor.page.getByText(scope)).toBeVisible();
  await expect(visitor.page.getByText('Nilkhet Market')).toHaveCount(0);

  // ---- every shop page on a phone
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [name, to, ready] of shopPages(item, order, atlas)) {
    await page.goto(to);
    await ready(page, 'en');
    await settled(page);
    await noSideways(page, `${name} at 390`);
  }

  // ---- screenshots, when asked for
  const folder = process.env.E2E_SHOTS;
  if (!folder) return;
  test.setTimeout(45 * 60_000);
  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const who = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
        await who.api.login(account);
        for (const [name, to, ready] of shopPages(item, order, atlas)) {
          await who.page.goto(to);
          await ready(who.page, lang);
          await settled(who.page);
          await noSideways(who.page, `${name} ${width} ${lang}`);
          await who.page.screenshot({ path: path.join(folder, `shop-${name}-${width}-${lang}-${scheme}.png`), fullPage: true });
        }
        await who.context.close();
      }
    }
  }
  for (const width of [360, 1920]) { // the two ends of the range, checked without keeping the pictures
    await page.setViewportSize({ width, height: 900 });
    for (const [name, to, ready] of shopPages(item, order, atlas)) {
      await page.goto(to);
      await ready(page, 'en');
      await settled(page);
      await noSideways(page, `${name} at ${width}`);
    }
  }
});
