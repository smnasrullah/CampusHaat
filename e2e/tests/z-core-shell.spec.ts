/**
 * Phase 23-0 shared core in real browsers: a notification opens what it is about and is read; the drawer's filter finds
 * a Settings tab; the quick messenger on the Messages icon replies inline; the chat privacy switches work both ways.
 * E2E_SHOTS=<folder> also saves screenshots at 390 / 768 / 1280 px, bn / en, light / dark (no sideways scroll on any).
 * The offline queue is in p-messenger; axe on every page (the new Settings tabs too) is in s-sweep.
 */
import path from 'node:path';
import type { Page } from '@playwright/test';
import { json } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t, tr, type Lang } from '../support/i18n.ts';

const wide = { viewport: { width: 1280, height: 900 } };
const log = (page: Page) => page.getByRole('log', { name: t('msg.title') });
interface Notice { id: string; read: boolean; target: { kind: string; id: string | null } }
interface Receipt { delivered_at: string | null; read_at: string | null }

test('a notification opens the order it is about, which is highlighted, and is then read', async ({ actors }) => {
  const seller = await actors.user('Nadia', wide);
  const buyer = await actors.user('Imran');
  const listing = await seller.api.createListing({ title: `Desk Lamp ${tag()}` });
  const order = await buyer.api.placeOrder(listing.id);
  const mine = async () => (await json<Notice[]>(seller.api.get('/notifications'))).find((n) => n.target.kind === 'order' && n.target.id === order.id);
  await expect.poll(async () => (await mine())?.read).toBe(false);

  await seller.page.goto('/app/notifications');
  await seller.page.getByRole('button', { name: new RegExp(order.order_no) }).first().click();
  await expect(seller.page).toHaveURL(new RegExp(`/app/sales/${order.id}$`)); // what I sold lives under Sales orders
  await expect(seller.page.locator('.arrival-highlight')).toHaveCount(1);
  await expect.poll(async () => (await mine())?.read).toBe(true);
});

test('the drawer finds a Settings tab by name; Enter opens it', async ({ actors }) => {
  const u = await actors.user('Sadia', wide);
  await u.page.goto('/app');
  const box = u.page.getByRole('searchbox', { name: t('nav.filter') });
  await box.fill(t('settings.tab.privacy'));
  await box.press('Enter');
  await expect(u.page).toHaveURL(/\/app\/settings\/privacy$/);
  await expect(u.page.getByRole('heading', { level: 1, name: t('settings.title') })).toBeVisible();
  await expect(u.page.getByRole('switch', { name: t('chat.readReceipts') })).toBeVisible();
});

test('the quick messenger: a new message is waiting on the icon; the reply goes from the popover', async ({ actors }) => {
  const mina = await actors.user('Mina', wide);
  const rafi = await actors.user('Rafi');
  const conv = await json<{ id: string }>(rafi.api.post('/conversations', { other_user_id: mina.id, first_message: 'Is the chemistry kit still there?' }));
  expect((await mina.api.post(`/conversations/${conv.id}/request/accept`, {})).ok()).toBe(true);

  await mina.page.goto('/app');
  await mina.page.locator('header').getByRole('button', { name: new RegExp(`^${t('nav.messages')}`) }).first().click(); // the top bar's icon, not the menu group
  const panel = mina.page.getByRole('dialog', { name: t('nav.messages') });
  await panel.getByText(rafi.fullName).first().click();
  await expect(log(mina.page).getByText('Is the chemistry kit still there?')).toBeVisible();
  const composer = panel.getByRole('textbox', { name: t('msg.type'), exact: true });
  await composer.fill('Yes, until Friday.');
  await composer.press('Enter');
  await expect.poll(async () => (await json<{ body: string }[]>(rafi.api.get(`/conversations/${conv.id}/messages`))).map((m) => m.body)).toContain('Yes, until Friday.');
  await expect(panel.getByRole('link', { name: t('msg.openFull') })).toHaveAttribute('href', `/app/messages?c=${conv.id}`);
});

test('read receipts turned off on the Privacy tab work both ways', async ({ actors }) => {
  const mina = await actors.user('Mina', wide);
  const rafi = await actors.user('Rafi');
  const conv = await json<{ id: string }>(rafi.api.post('/conversations', { other_user_id: mina.id, first_message: 'Hello' }));
  expect((await mina.api.post(`/conversations/${conv.id}/request/accept`, {})).ok()).toBe(true);

  await mina.page.goto('/app/settings/privacy');
  const receipts = mina.page.getByRole('switch', { name: t('chat.readReceipts') });
  await expect(receipts).toBeChecked();
  await receipts.click();
  await expect(receipts).not.toBeChecked();
  await mina.page.reload();
  await expect(mina.page.getByRole('switch', { name: t('chat.readReceipts') })).not.toBeChecked(); // saved, not just drawn

  // Rafi's message, read by Mina: Rafi is not told
  const fromRafi = await json<{ id: string; seq: number }>(rafi.api.post(`/conversations/${conv.id}/messages`, { body: 'Did you get the notes?', client_msg_id: `e2e${tag()}${tag()}` }));
  expect((await mina.api.post(`/conversations/${conv.id}/read`, { seq: fromRafi.seq })).ok()).toBe(true);
  expect((await json<Receipt>(rafi.api.get(`/conversations/${conv.id}/messages/${fromRafi.id}/receipt`))).read_at).toBeNull();
  // Mina's message, read by Rafi: Mina, who hides hers, does not see his either
  const fromMina = await json<{ id: string; seq: number }>(mina.api.post(`/conversations/${conv.id}/messages`, { body: 'Yes, thanks.', client_msg_id: `e2e${tag()}${tag()}` }));
  expect((await rafi.api.post(`/conversations/${conv.id}/read`, { seq: fromMina.seq })).ok()).toBe(true);
  const r = await json<Receipt>(mina.api.get(`/conversations/${conv.id}/messages/${fromMina.id}/receipt`));
  expect(r.read_at).toBeNull();
  expect(r.delivered_at).not.toBeNull(); // read counts as delivered, and delivery is never hidden
});

test('screenshots of the shared core at 390 / 768 / 1280, bn / en, light / dark; nothing scrolls sideways', async ({ actors }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(30 * 60_000);
  actors.allow(/^requestfailed .*ERR_INTERNET_DISCONNECTED/, 'the offline line is photographed with the browser offline');
  actors.allow(/^console WebSocket connection to .* failed/, 'the live socket cannot connect while offline');
  const seller = await actors.user('Nadia');
  const buyer = await actors.user('Imran');
  const listing = await seller.api.createListing({ title: `Desk Lamp ${tag()}` });
  const order = await buyer.api.placeOrder(listing.id);
  await json(buyer.api.post('/conversations', { other_user_id: seller.id, first_message: 'Is the lamp still there?' }));

  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const who = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
        await who.api.login(seller);
        const page = who.page;
        const shot = async (name: string) => {
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${width} scrolls sideways`).toBeLessThanOrEqual(0);
          await page.screenshot({ path: path.join(folder!, `core-${name}-${width}-${lang}-${scheme}.png`) });
        };
        await page.goto('/app/notifications');
        await expect(page.getByRole('button', { name: new RegExp(order.order_no) }).first()).toBeVisible();
        await shot('notifications');
        await page.goto('/app/settings/privacy');
        await expect(page.getByRole('switch').first()).toBeVisible();
        await shot('settings-privacy');
        await page.goto('/app');
        await page.locator('header').getByRole('button', { name: new RegExp(`^${tr(lang, 'nav.messages')}`) }).first().click();
        await expect(page.getByRole('dialog', { name: tr(lang, 'nav.messages') }).getByText(buyer.fullName).first()).toBeVisible();
        await shot('quick-messenger');
        await page.keyboard.press('Escape');
        await who.context.setOffline(true);
        await expect(page.getByText(tr(lang, 'conn.offline'))).toBeVisible();
        // the line sits right under the bar, never over the page's own controls
        const bar = await page.locator('header').first().boundingBox();
        const line = await page.locator('[data-connection]').boundingBox();
        expect(Math.abs((line?.y ?? 0) - ((bar?.y ?? 0) + (bar?.height ?? 0))), `offline line ${width}`).toBeLessThanOrEqual(1);
        await shot('offline');
        await who.context.setOffline(false);
        await who.context.close();
      }
    }
  }
});
