/**
 * Phase 19-5 bug sweep: every screen of every account type, opened the way a person does with the dev tools open.
 * The guard (support/guard.ts) fails a test that sees a console error, a failed request or a 4xx / 5xx; the probe
 * (support/sweep.ts) looks at what was drawn: sideways scroll, raw i18n keys, "undefined", dead links, broken pictures,
 * controls without a name. Two looks per screen: a phone in Bangla (light) and a desktop in English (dark).
 * `E2E_SHOTS=<folder>` also saves every screen.
 */
import fs from 'node:fs';
import path from 'node:path';
import { json } from '../support/api.ts';
import { newPhone, newTrxId, tag } from '../support/data.ts';
import { expect, test, type Actor, type Actors } from '../support/fixtures.ts';
import type { Lang } from '../support/i18n.ts';
import { PAGES, visit, type Finding } from '../support/sweep.ts';

const LOOKS = [
  { width: 390, height: 844, lang: 'bn' as Lang, scheme: 'light' as const },
  { width: 1280, height: 900, lang: 'en' as Lang, scheme: 'dark' as const },
];
const SHOTS = process.env.E2E_SHOTS;

type Who = Actor | null;

async function sweepPages(actors: Actors, who: Who, kind: keyof typeof PAGES, extra: string[] = []): Promise<Finding[]> {
  const found: Finding[] = [];
  for (const look of LOOKS) {
    const g = await actors.guest({ lang: look.lang, colorScheme: look.scheme, viewport: { width: look.width, height: look.height } });
    if (who) await g.api.login(who);
    for (const p of [...PAGES[kind], ...extra]) {
      const where = `${kind} ${look.width}px ${look.lang} ${look.scheme}`;
      found.push(...(await visit(g.page, p, where)));
      if (SHOTS) {
        const dir = path.join(SHOTS, kind, `${look.width}-${look.lang}-${look.scheme}`);
        fs.mkdirSync(dir, { recursive: true });
        await g.page.screenshot({ path: path.join(dir, `${p.replace(/\W+/g, '_') || 'home'}.png`), fullPage: true });
      }
    }
    await g.context.close();
  }
  return found;
}

function report(found: Finding[]): string[] {
  return found.map((f) => `${f.where}: ${f.what}`);
}

test('sweep: a visitor sees every public and sign-in screen cleanly', async ({ actors }) => {
  expect(report(await sweepPages(actors, null, 'guest'))).toEqual([]);
});

test('sweep: a student / teacher account opens every screen of its own', async ({ actors }) => {
  const user = await actors.user('SweepUser');
  expect(report(await sweepPages(actors, user, 'user'))).toEqual([]);
});

test('sweep: a delivery account opens every screen of its console', async ({ actors }) => {
  const courier = await actors.courier('SweepRider');
  expect(report(await sweepPages(actors, courier, 'delivery'))).toEqual([]);
});

test('sweep: a shop account opens every screen of its console', async ({ actors }) => {
  const shop = await actors.shopkeeper('SweepShop');
  expect(report(await sweepPages(actors, shop, 'shop'))).toEqual([]);
});

test('sweep: an admin opens every screen of the admin console', async ({ actors }) => {
  const found: Finding[] = [];
  for (const look of LOOKS) {
    const g = await actors.adminPage({ lang: look.lang, colorScheme: look.scheme, viewport: { width: look.width, height: look.height } });
    for (const p of PAGES.admin) {
      found.push(...(await visit(g.page, p, `admin ${look.width}px ${look.lang} ${look.scheme}`)));
    }
    await g.context.close();
  }
  expect(report(found)).toEqual([]);
});

test('sweep: screens that need data - listing, order at every step, job, contract, shop order, courier job', async ({ actors }) => {
  test.setTimeout(900_000); // about 90 screens, two looks each, and an order walked through to the end
  actors.allow(/^http 404 \S*\/public\/postings\/[0-9a-f-]{36}$/, 'a visitor is told a university-only post does not exist');
  const [seller, buyer, courier, shop] = await Promise.all([actors.user('SweepSeller'), actors.user('SweepBuyer'), actors.courier('SweepCourier'), actors.shopkeeper('SweepShopkeeper')]);
  const admin = await actors.adminPage();
  const listing = await seller.api.createListing({ quantity: 5 });
  const shopListing = await shop.api.createListing({ quantity: 5 });
  const post = await json(seller.api.post('/postings', { post_type: 'task', visibility: 'public', title: `Sweep task ${tag()}`, description: 'Typeset a short report in LaTeX before the submission date.', budget_min: '500', budget_max: '900' }));
  const uni = await json(seller.api.post('/postings', { post_type: 'job', visibility: 'university', title: `Sweep campus job ${tag()}`, description: 'Help with the department fair, two afternoons next month.', budget_min: '300', budget_max: '600' }));

  const found: Finding[] = [];
  const looks = async (who: Who, items: [string, string][]) => {
    for (const look of LOOKS) {
      const g = await actors.guest({ lang: look.lang, colorScheme: look.scheme, viewport: { width: look.width, height: look.height } });
      if (who) await g.api.login(who);
      for (const [label, p] of items) found.push(...(await visit(g.page, p, `${label} ${look.width}px ${look.lang} ${look.scheme}`)));
      await g.context.close();
    }
  };
  const seeAll = async (step: string, orderId: string) => {
    await looks(buyer, [[`${step} buyer`, `/app/orders/${orderId}`]]);
    await looks(seller, [[`${step} seller`, `/app/orders/${orderId}`]]);
  };

  // public screens with real data, for a visitor and for a member
  await looks(null, [['guest', `/listing/${listing.id}`], ['guest', `/jobs/${post.id}`], ['guest', `/jobs/${uni.id}`], ['guest', `/listing/${shopListing.id}`]]);
  await looks(buyer, [['buyer', `/listing/${listing.id}`], ['buyer', `/jobs/${post.id}`], ['buyer', `/listing/${shopListing.id}`], ['buyer', '/app/messages']]);
  await looks(seller, [['own listing', `/listing/${listing.id}`], ['own post', `/jobs/${post.id}`], ['own post', '/app/posts']]);

  // a delivery order, step by step
  const order = await buyer.api.placeOrder(listing.id);
  await seeAll('placed', order.id);
  await json(seller.api.post(`/orders/${order.id}/accept`));
  await seeAll('awaiting_courier_selection', order.id);
  await courier.api.offer(order.id, '120', 45);
  await looks(courier, [['courier', '/delivery/requests'], ['courier', '/delivery']]);
  await seeAll('offer made', order.id);
  const offers = await json<{ id: string }[]>(buyer.api.get(`/orders/${order.id}/offers`));
  await json(buyer.api.post(`/orders/${order.id}/offers/${offers[0].id}/select`));
  await seeAll('awaiting_fee_payment', order.id);
  await json(buyer.api.payFee(order.id, newPhone(), newTrxId()));
  await seeAll('fee_verifying', order.id);
  const payments = await json<{ id: string; order_id: string }[]>((await admin.api.get('/admin/payments')));
  await json(admin.api.money(`/admin/payments/${payments.find((p) => p.order_id === order.id)!.id}/verify`));
  await looks(courier, [['assigned courier', `/delivery/jobs/${order.id}`]]);
  await json(courier.api.post(`/orders/${order.id}/courier/picked-up`));
  await json(courier.api.post(`/orders/${order.id}/courier/out-for-delivery`));
  await json(courier.api.post(`/orders/${order.id}/courier/delivered`));
  await seeAll('delivered', order.id);
  await looks(courier, [['courier delivered', `/delivery/jobs/${order.id}`]]);
  await json(buyer.api.post(`/orders/${order.id}/confirm-received`));
  await seeAll('completed', order.id);
  await looks(courier, [['courier', '/delivery/earnings']]);

  // a pickup order at the shop
  const pick = await buyer.api.placeOrder(shopListing.id, { fulfillment: 'pickup', item_payment_method: 'cash_at_pickup', drop_area_id: undefined, drop_address: undefined });
  await looks(shop, [['shop new order', `/shop/orders/${pick.id}`], ['shop', '/shop/orders'], ['shop', '/shop']]);
  await json(shop.api.post(`/orders/${pick.id}/accept`));
  await json(shop.api.post(`/orders/${pick.id}/ready`));
  await looks(shop, [['shop ready', `/shop/orders/${pick.id}`]]);
  await looks(buyer, [['buyer pickup ready', `/app/orders/${pick.id}`]]);

  // the admin's views of those orders
  for (const look of LOOKS) {
    const g = await actors.adminPage({ lang: look.lang, colorScheme: look.scheme, viewport: { width: look.width, height: look.height } });
    for (const p of ['/admin/orders', '/admin/payments', '/admin/payouts', '/admin/reconciliation']) found.push(...(await visit(g.page, p, `admin data ${look.width}px ${look.lang} ${look.scheme}`)));
    await g.context.close();
  }
  expect(report(found)).toEqual([]);
});
