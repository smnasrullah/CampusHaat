/** The buyer disputes a delivered escrow order; the admin refunds it and records the money sent back. */
import { json } from '../support/api.ts';
import { newPhone, newTrxId, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { button, expectTimeline, field, row } from '../support/ui.ts';

test('dispute, then an admin refund', async ({ actors, admin }) => {
  const [seller, buyer, courier] = await Promise.all([actors.verified('Seller'), actors.verified('Buyer'), actors.courier('Rider')]);

  // ---- a paid and delivered order (that pipeline is spec c)
  const listing = await seller.api.createListing();
  const order = await buyer.api.placeOrder(listing.id, { item_payment_method: 'escrow' });
  await json(seller.api.post(`/orders/${order.id}/accept`));
  await courier.api.offer(order.id, '80.00', 40);
  const [offer] = await json<{ id: string }[]>(buyer.api.get(`/orders/${order.id}/offers`));
  await json(buyer.api.post(`/orders/${order.id}/offers/${offer.id}/select`));
  const sender = newPhone();
  const payment = await json(buyer.api.payFee(order.id, sender));
  await json((await admin.api()).money(`/admin/payments/${payment.id}/verify`));
  for (const step of ['picked-up', 'out-for-delivery', 'delivered']) await json(courier.api.post(`/orders/${order.id}/courier/${step}`));

  // ---- the buyer reports a problem
  await buyer.page.goto(`/app/orders/${order.id}`);
  await button(buyer.page, 'order.dispute').click();
  const dispute = buyer.page.getByRole('dialog');
  await field(dispute, 'contract.disputeReason').fill('Half of the pages are missing');
  await button(dispute, 'order.dispute').click();
  await expect(buyer.page.getByText(t('order.status.disputed')).first()).toBeVisible();

  // ---- the admin proposes the refund, approves it, and records sending it
  const adminUi = await actors.adminPage();
  await adminUi.page.goto('/admin/orders');
  await row(adminUi.page, order.order_no).getByRole('button', { name: t('admin.proposeRefund'), exact: true }).click();
  const proposal = adminUi.page.getByRole('dialog');
  await expect(field(proposal, 'admin.itemRefund')).toHaveValue('450.00');
  await field(proposal, 'admin.feeBearer').selectOption('courier');
  const reason = `Pages missing ${tag()}`;
  await field(proposal, 'common.reason').fill(reason);
  await button(proposal, 'common.submit').click();
  await expect(proposal).toBeHidden();

  await adminUi.page.goto('/admin/refunds');
  await row(adminUi.page, reason).getByRole('button', { name: t('common.approve'), exact: true }).click();
  await expect(row(adminUi.page, reason)).toHaveCount(0); // left the "waiting for approval" list
  await field(adminUi.page, 'common.status').selectOption('approved');
  await row(adminUi.page, reason).getByRole('button', { name: t('admin.sendRefund'), exact: true }).click();
  const pay = adminUi.page.getByRole('dialog');
  await expect(pay).toContainText(sender.slice(-4));
  await field(pay, 'order.trxId').fill(newTrxId());
  await button(pay, 'admin.sendRefund').click();
  await expect(pay).toBeHidden();

  await buyer.page.reload();
  await expectTimeline(buyer.page, ['placed', 'awaiting_courier_selection', 'awaiting_fee_payment', 'fee_verifying', 'courier_assigned', 'picked_up_by_courier', 'out_for_delivery', 'delivered', 'disputed', 'refunded']);
  await expect(buyer.page.getByText(t('order.refundStatus.paid'), { exact: true })).toBeVisible();

  const money = await json<{ held: string; refunds: { buyer_amount: string; status: string }[] }>(buyer.api.get(`/orders/${order.id}/money`));
  expect(money.refunds).toEqual([expect.objectContaining({ buyer_amount: '530.00', status: 'paid' })]); // item + fee
  expect(Number(money.held)).toBe(0);
  expect((await json((await admin.api()).get('/admin/reconciliation'))).issues).toEqual([]);
});
