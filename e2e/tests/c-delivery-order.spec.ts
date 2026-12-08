/**
 * The whole delivery pipeline in browsers: list a book -> order -> two couriers offer -> buyer picks -> pays ->
 * admin verifies -> courier delivers -> buyer confirms -> admin pays the courier. The buyer's timeline is checked
 * after every step.
 */
import type { Page } from '@playwright/test';
import { json, type OrderData } from '../support/api.ts';
import { newPhone, newTrxId, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { totp } from '../support/totp.ts';
import { button, expectTimeline, field, fillOtp, heading, row } from '../support/ui.ts';

test('delivery order from listing to courier payout', async ({ actors }) => {
  const [seller, buyer, chosen, other] = await Promise.all([actors.verified('Seller'), actors.verified('Buyer'), actors.courier('Rider'), actors.courier('Spare')]);
  const admin = await actors.adminPage();

  const rules = `Delivery rules ${tag()}`;
  await admin.page.goto('/admin/rules');
  await field(admin.page, 'admin.titleEn').fill(rules);
  await field(admin.page, 'admin.titleBn').fill(`ডেলিভারি নিয়ম ${tag()}`);
  await field(admin.page, 'admin.rulesEn').fill('Handle parcels with care.');
  await field(admin.page, 'admin.rulesBn').fill('পার্সেল যত্নে রাখুন।');
  await button(admin.page, 'admin.publishRules').click();
  await expect(field(admin.page, 'admin.titleEn')).toHaveValue('');

  // ---- the seller lists a book
  const title = `Organic Chemistry ${tag()}`;
  const dhaka = await seller.api.districtId('Dhaka');
  await seller.page.goto('/app/sell');
  await field(seller.page, 'listing.title').fill(title);
  await seller.page.getByLabel(`${t('listing.price')} (৳)`, { exact: true }).fill('450');
  await field(seller.page, 'listing.area').selectOption(dhaka);
  await button(seller.page, 'listing.create').click();
  await expect(seller.page).toHaveURL(/\/listing\/[0-9a-f-]{36}$/);
  const listingUrl = seller.page.url();

  // ---- the buyer orders it with delivery
  await buyer.page.goto(listingUrl);
  // the listing is public and shows before the session is restored: a click before that is a signed-out "buy"
  await expect(buyer.page.getByRole('banner').getByText(buyer.fullName.split(' ')[0], { exact: true })).toBeVisible();
  await button(buyer.page, 'listing.buyNow').click();
  const checkout = buyer.page.getByRole('dialog');
  await field(checkout, 'checkout.dropArea').selectOption(dhaka);
  await field(checkout, 'checkout.dropAddress').fill('Hall 3, Room 12');
  await button(checkout, 'checkout.place').click();
  await expect(buyer.page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);
  const orderId = buyer.page.url().split('/').pop()!;
  const placed = await buyer.api.order(orderId);

  const done = ['placed'];
  const reached = async (...statuses: string[]) => {
    done.push(...statuses);
    await buyer.page.reload();
    await expectTimeline(buyer.page, done);
  };
  await expectTimeline(buyer.page, done);

  await seller.page.goto(`/app/orders/${orderId}`);
  await button(seller.page, 'order.accept').click();
  await reached('awaiting_courier_selection');

  // ---- two couriers read the new rules and offer
  const offer = async (page: Page, fee: string, minutes: string) => {
    await page.goto('/delivery/rules');
    await expect(heading(page, rules)).toBeVisible();
    await button(page, 'delivery.ack').click();
    await expect(page.getByText(t('delivery.rulesAccepted'))).toBeVisible();
    await page.goto('/delivery/requests');
    const card = page.getByRole('listitem').filter({ has: heading(page, title) });
    await button(card, 'delivery.makeOffer').click();
    await card.getByRole('textbox', { name: t('courier.offer.fee') }).fill(fee);
    await card.getByRole('textbox', { name: t('courier.offer.eta') }).fill(minutes);
    await button(card, 'delivery.sendOffer').click();
    await expect(page.getByText(t('delivery.offerSent')).first()).toBeVisible();
  };
  await offer(chosen.page, '120', '45');
  await offer(other.page, '150', '30');

  // ---- the buyer sees both and picks one
  await buyer.page.reload();
  const offerCard = (who: { fullName: string }) => buyer.page.locator('div.card').filter({ hasText: who.fullName.split(' ')[0] }).filter({ has: button(buyer.page, 'order.selectCourier') });
  await expect(offerCard(chosen)).toContainText('120');
  await expect(offerCard(other)).toContainText('150');
  await button(offerCard(chosen), 'order.selectCourier').click();
  await reached('awaiting_fee_payment');

  // ---- pays by TrxID, the admin verifies
  const trx = newTrxId();
  await field(buyer.page, 'order.senderNumber').fill(newPhone());
  await field(buyer.page, 'order.trxId').fill(trx);
  await button(buyer.page, 'order.submitPayment').click();
  await expect(buyer.page.getByText(t('order.verifying'))).toBeVisible();
  await reached('fee_verifying');

  await admin.page.goto('/admin/payments');
  await row(admin.page, trx).getByRole('button', { name: t('admin.verifyPayment'), exact: true }).click();
  await expect(row(admin.page, trx)).toHaveCount(0);
  await reached('courier_assigned');
  expect((await buyer.api.order(orderId)).courier_id).toBe(chosen.id);

  // ---- the courier delivers: each step asks first; the last one takes the code the buyer reads out
  await chosen.page.goto(`/delivery/jobs/${orderId}`);
  for (const [step, status] of [['order.pickedUp', 'picked_up_by_courier'], ['order.outForDelivery', 'out_for_delivery']] as const) {
    await button(chosen.page, step).click();
    await chosen.page.getByRole('dialog').getByRole('button', { name: t('courier.job.yes'), exact: true }).click();
    await reached(status);
  }
  const code = (await buyer.page.getByRole('region', { name: t('order.code.title') }).locator('p.font-mono').innerText()).trim();
  expect(code).toMatch(/^\d{4}$/);
  await button(chosen.page, 'order.delivered').click();
  const sheet = chosen.page.getByRole('dialog');
  await field(sheet, 'courier.handoff.code').fill(code);
  await button(sheet, 'courier.handoff.confirm').click();
  await reached('delivered');

  await button(buyer.page, 'order.confirmReceived').click();
  await expect(heading(buyer.page, t('order.money'))).toBeVisible();
  await reached('completed');

  // ---- the courier saves a wallet, the admin pays it out
  const wallet = newPhone();
  await chosen.page.goto('/delivery/earnings');
  await field(chosen.page, 'wallet.number').fill(wallet);
  // the only way this courier has is the authenticator app: no picker, just its six boxes
  await fillOtp(chosen.page, 'auth.totpEnter', await totp(chosen.secret));
  await button(chosen.page, 'common.save').click();
  await expect(chosen.page.getByText(t('wallet.saved'))).toBeVisible();

  const payoutTrx = newTrxId();
  await admin.page.goto('/admin/payouts');
  const due = row(admin.page, chosen.fullName);
  await expect(due).toContainText('120');
  await due.getByRole('button', { name: t('admin.markPaid'), exact: true }).click();
  const dialog = admin.page.getByRole('dialog');
  await expect(dialog).toContainText(wallet.slice(-4));
  await field(dialog, 'order.trxId').fill(payoutTrx);
  await button(dialog, 'admin.markPaid').click();
  await expect(dialog).toBeHidden();
  await expect(row(admin.page, payoutTrx)).toBeVisible();

  await chosen.page.goto('/delivery/earnings/paid'); // payouts and their TrxIDs are on the Paid tab
  await expect(chosen.page.getByText(payoutTrx, { exact: false })).toBeVisible();

  // the same history from the API, and the books still balance
  const final: OrderData = await buyer.api.order(orderId);
  expect(final.order_no).toBe(placed.order_no);
  expect(final.events.map((e) => e.to_status)).toEqual(done);
  expect((await json(admin.api.get('/admin/reconciliation'))).issues).toEqual([]);
});
