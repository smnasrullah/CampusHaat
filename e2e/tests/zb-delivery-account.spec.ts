/**
 * Phase 23-2: the delivery account in a real browser, on a phone (390 px) with a slow network. A courier signs up through
 * the screens, sends the NID, is approved, is stopped by the rules bar until they accept the rules, switches on, follows
 * the "new request" notice to the request and offers; the buyer picks and pays, the "pick up" notice opens the job; the
 * courier reads the address, picks up, taps "On my way" with no signal (the step waits on the phone and goes when the
 * signal is back), delivers with the buyer's code, and sees the job in Earnings. E2E_SHOTS=<folder> also saves the
 * courier screens at 390 / 768 / 1280, bn / en, light / dark.
 */
import path from 'node:path';
import type { Page } from '@playwright/test';
import { Api, json } from '../support/api.ts';
import { newPhone, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { sendNid, signUpThroughUi } from '../support/flows.ts';
import { t, tr, type Lang } from '../support/i18n.ts';
import { button, field } from '../support/ui.ts';

const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

/** Roughly a busy 3G connection: every request waits, big files crawl. The same session also takes the signal away
 *  (a second one, as context.setOffline() opens, would fight it over the page's network conditions). */
async function slowNetwork(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const set = (offline: boolean) => cdp.send('Network.emulateNetworkConditions', { offline, latency: 300, downloadThroughput: (750 * 1024) / 8, uploadThroughput: (250 * 1024) / 8 });
  await set(false);
  return { offline: () => set(true), online: () => set(false) };
}

/** Opens the notification whose text is `text` from the notifications page, the way a person would. */
async function openNotice(page: Page, text: string) {
  await page.goto('/app/notifications');
  await page.getByRole('button', { name: text }).first().click(); // the row also says "New:" and the time
}

test('a courier signs up, is approved, accepts the rules and delivers on a slow phone, with a step sent after the signal came back', async ({ actors, admin }) => {
  test.setTimeout(6 * 60_000);
  actors.allow(/ERR_INTERNET_DISCONNECTED|WebSocket/, 'the phone is taken offline on purpose: its requests fail until the signal is back');

  // ---- sign up and NID through the screens, approval by the admin
  const guest = await actors.guest(phone);
  const page = guest.page;
  const name = `Rider${tag()} E2E`;
  const account = await signUpThroughUi(page, name, null);
  await sendNid(page, name);
  const api = new Api(page.context().request);
  await api.login(account);
  const courierId = (await json<{ id: string }>(api.get('/me'))).id;
  await admin.approveKyc(courierId);
  await admin.approveApplication(courierId);
  // a new courier has accepted no rules yet; publish some only on an empty database, so that a spec running beside this one
  // is not handed newer rules between its courier's "accept" and its offer
  if (!(await json(api.get('/delivery/rules')))) {
    await json((await admin.api()).post('/admin/delivery-rules', { title_en: `Delivery rules ${tag()}`, title_bn: `ডেলিভারি নিয়ম ${tag()}`, body_en: 'Keep parcels dry and sealed.', body_bn: 'পার্সেল শুকনো ও বন্ধ রাখুন।' }));
  }

  const network = await slowNetwork(page);
  await page.reload();
  await expect(page).toHaveURL(/\/delivery$/);

  // ---- the status tracker names the one thing left; elsewhere a bar keeps it in view
  await page.goto('/delivery/status');
  await expect(page.getByRole('link', { name: t('delivery.readRules') })).toBeVisible();
  await page.goto('/delivery/jobs');
  await page.getByRole('link', { name: new RegExp(t('delivery.rulesPending')) }).click();
  await expect(page).toHaveURL(/\/delivery\/rules$/);
  await button(page, 'delivery.ack').click();
  await expect(page.getByText(t('delivery.rulesAccepted'))).toBeVisible();
  await page.goto('/delivery/jobs');
  await expect(page.getByRole('link', { name: new RegExp(t('delivery.rulesPending')) })).toHaveCount(0);

  // ---- a new courier starts off: no requests until they switch on
  await page.goto('/delivery/requests');
  await expect(page.getByText(t('courier.off.title'))).toBeVisible();
  await page.goto('/delivery/availability');
  await page.getByRole('switch', { name: new RegExp(t('delivery.unavailable')) }).click();
  await expect(page.getByRole('switch', { name: new RegExp(t('delivery.available')) })).toHaveAttribute('aria-checked', 'true');
  // the switch answers at once; on a slow line the server hears it a moment later
  await expect.poll(async () => (await json<{ available: boolean }>(api.get('/delivery/me'))).available).toBe(true);

  // ---- an order in Dhaka: the notice leads to the request, the courier offers
  const [seller, buyer] = await Promise.all([actors.user('Nadia'), actors.user('Imran')]);
  const title = `Physics Lab Manual ${tag()}`;
  const listing = await seller.api.createListing({ title });
  const order = await buyer.api.placeOrder(listing.id, { note: 'Call me from the hall gate' });
  await json(seller.api.post(`/orders/${order.id}/accept`));
  await openNotice(page, t('notice.courier_request', { order_no: order.order_no }));
  await expect(page).toHaveURL(/\/delivery\/requests$/);
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await button(card, 'delivery.makeOffer').click();
  await button(card, 'delivery.sendOffer').click();
  await expect(card.getByText(t('courier.offer.badFee'))).toBeVisible(); // nothing typed: told what is missing
  await card.getByRole('textbox', { name: t('courier.offer.fee') }).fill('60');
  await card.getByRole('group', { name: t('courier.offer.eta') }).getByRole('button').first().click();
  await button(card, 'delivery.sendOffer').click();
  await expect(card.getByText(t('courier.state.sent'))).toBeVisible();

  // ---- the buyer picks and pays; the "pick up" notice opens the job
  const [offer] = await json<{ id: string }[]>(buyer.api.get(`/orders/${order.id}/offers`));
  await json(buyer.api.post(`/orders/${order.id}/offers/${offer.id}/select`));
  const payment = await json<{ id: string }>(buyer.api.payFee(order.id, newPhone()));
  await json((await admin.api()).money(`/admin/payments/${payment.id}/verify`));
  await openNotice(page, t('notice.pickup_ready', { order_no: order.order_no }));
  await expect(page).toHaveURL(new RegExp(`/delivery/jobs/${order.id}$`));
  await expect(page.getByText('Call me from the hall gate')).toBeVisible();
  await button(page, 'courier.job.showAddress').click();
  await expect(page.getByText('Hall 3, Room 12')).toBeVisible();

  const confirmStep = async (key: string) => {
    await button(page, key).click();
    await page.getByRole('dialog').getByRole('button', { name: t('courier.job.yes'), exact: true }).click();
  };
  await confirmStep('order.pickedUp');
  await expect.poll(async () => (await buyer.api.order(order.id)).status).toBe('picked_up_by_courier');

  // ---- no signal: the step waits on the phone, then goes by itself
  await network.offline();
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await confirmStep('order.outForDelivery');
  await expect(page.getByText(t('courier.sync.waiting'))).toBeVisible();
  expect((await buyer.api.order(order.id)).status).toBe('picked_up_by_courier');
  await network.online();
  await expect.poll(async () => (await buyer.api.order(order.id)).status, { timeout: 30_000 }).toBe('out_for_delivery');
  await expect(page.getByText(t('courier.sync.waiting'))).toHaveCount(0);

  // ---- the buyer reads out the code; a wrong one is refused, the right one delivers
  const { code } = await json<{ code: string }>(buyer.api.get(`/orders/${order.id}/handoff-code`));
  const wrong = String((Number(code) + 1) % 10000).padStart(4, '0');
  actors.allow(/^http 400 \S+\/courier\/delivered/, 'a wrong code is typed on purpose');
  await button(page, 'order.delivered').click();
  let sheet = page.getByRole('dialog');
  await field(sheet, 'courier.handoff.code').fill(wrong);
  await button(sheet, 'courier.handoff.confirm').click();
  await expect(page.getByText(t('errors.wrong_handoff_code'))).toBeVisible();
  await button(page, 'courier.conflict.dismiss').click();
  await button(page, 'order.delivered').click();
  sheet = page.getByRole('dialog');
  await field(sheet, 'courier.handoff.code').fill(code);
  await button(sheet, 'courier.handoff.confirm').click();
  await expect.poll(async () => (await buyer.api.order(order.id)).status, { timeout: 30_000 }).toBe('delivered');
  // the address goes away with the delivery
  actors.allow(/^http 409 \S+\/address$/, 'the address is asked for after delivery to prove it is gone');
  expect((await api.get(`/delivery/jobs/${order.id}/address`)).status()).toBe(409);

  // ---- confirmed: the job and what it earned are in Earnings and History
  await json(buyer.api.post(`/orders/${order.id}/confirm-received`));
  await page.goto('/delivery/earnings');
  await expect(page.getByRole('link', { name: order.order_no })).toBeVisible();
  await page.goto('/delivery/history');
  await expect(page.getByText(order.order_no)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'no sideways scroll at 390 px').toBeLessThanOrEqual(0);
});

test('screenshots of the delivery console at 390 / 768 / 1280, bn / en, light / dark; nothing scrolls sideways', async ({ actors, admin }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(45 * 60_000);
  const courier = await actors.courier('Rider');
  const [seller, buyer] = await Promise.all([actors.user('Nadia'), actors.user('Imran')]);
  const open = await seller.api.createListing({ title: `Engineering Drawing Set ${tag()}` });
  const running = await seller.api.createListing({ title: `Anatomy Atlas ${tag()}` });
  const request = await buyer.api.placeOrder(open.id);
  await json(seller.api.post(`/orders/${request.id}/accept`));
  const job = await buyer.api.placeOrder(running.id);
  await json(seller.api.post(`/orders/${job.id}/accept`));
  await courier.api.offer(job.id, '70', 45);
  const [offer] = await json<{ id: string }[]>(buyer.api.get(`/orders/${job.id}/offers`));
  await json(buyer.api.post(`/orders/${job.id}/offers/${offer.id}/select`));
  const payment = await json<{ id: string }>(buyer.api.payFee(job.id, newPhone()));
  await json((await admin.api()).money(`/admin/payments/${payment.id}/verify`));

  const h1 = async (p: Page) => { await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); };
  const pages: [string, string, (p: Page, l: Lang) => Promise<void>][] = [
    ['home', '/delivery', h1],
    ['requests', '/delivery/requests', async (p) => { await expect(p.getByText(open.title).first()).toBeVisible(); }],
    ['offers', '/delivery/offers', async (p) => { await expect(p.getByText(running.title).first()).toBeVisible(); }],
    ['job', `/delivery/jobs/${job.id}`, async (p) => { await expect(p.getByText(job.order_no).first()).toBeVisible(); }],
    ['active', '/delivery/jobs', async (p) => { await expect(p.getByText(job.order_no).first()).toBeVisible(); }],
    ['history', '/delivery/history', h1],
    ['earnings', '/delivery/earnings', h1],
    ['availability', '/delivery/availability', async (p, l) => { await expect(p.getByText(tr(l, 'courier.hours.title'))).toBeVisible(); }],
    ['profile', '/delivery/profile', h1],
    ['status', '/delivery/status', h1],
    ['rules', '/delivery/rules', h1],
    ['help', '/delivery/help', async (p, l) => { await expect(p.getByText(tr(l, 'courier.help.handoff.q'))).toBeVisible(); }],
  ];
  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const who = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
        await who.api.login(courier);
        for (const [name, to, ready] of pages) {
          await who.page.goto(to);
          await ready(who.page, lang);
          expect(await who.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${width} ${lang} scrolls sideways`).toBeLessThanOrEqual(0);
          await who.page.screenshot({ path: path.join(folder!, `delivery-${name}-${width}-${lang}-${scheme}.png`), fullPage: true });
        }
        await who.context.close();
      }
    }
  }
});
