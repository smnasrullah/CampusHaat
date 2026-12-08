/** Pickup from a shop: the shop accepts -> says "ready" (the buyer gets the message) -> hands over. */
import { json } from '../support/api.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { button, expectTimeline, field, heading } from '../support/ui.ts';

test('pickup order at a shop', async ({ actors }) => {
  const [shop, buyer] = await Promise.all([actors.shopkeeper(), actors.verified('Buyer')]);
  const listing = await shop.api.createListing({ quantity: 5 });

  await buyer.page.goto(`/listing/${listing.id}`);
  // the listing is public and shows before the session is restored: a click before that is a signed-out "buy"
  await expect(buyer.page.getByRole('banner').getByText(buyer.fullName.split(' ')[0], { exact: true })).toBeVisible();
  await button(buyer.page, 'listing.buyNow').click();
  const checkout = buyer.page.getByRole('dialog');
  await checkout.getByRole('radio', { name: new RegExp(t('checkout.pickup')) }).check();
  await expect(field(checkout, 'checkout.payment')).toHaveValue('cash_at_pickup');
  await button(checkout, 'checkout.place').click();
  await expect(buyer.page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);
  const orderId = buyer.page.url().split('/').pop()!;
  const { order_no } = await buyer.api.order(orderId);

  await shop.page.goto('/shop/orders');
  const card = shop.page.getByRole('listitem').filter({ hasText: order_no });
  await button(card, 'shop.q.accept').click();
  await button(shop.page.getByRole('dialog'), 'shop.q.accept').click();
  await button(card, 'shop.q.ready').click();
  await button(shop.page.getByRole('dialog'), 'shop.q.ready').click();
  await expect(card.getByRole('button', { name: t('shop.q.handover') })).toBeVisible();

  // the buyer is told: a message in the order chat and a notification
  await buyer.page.goto(`/app/messages?context=${orderId}`);
  await expect(buyer.page.getByText(t('chat.system.order.ready_for_pickup')).first()).toBeVisible();
  const notices = await json<{ type: string; payload: { order_no?: string; status?: string } }[]>(buyer.api.get('/notifications'));
  expect(notices).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ order_no, status: 'ready_for_pickup' }) }));

  // at the counter the buyer shows the code; the shop types it
  await buyer.page.goto(`/app/orders/${orderId}`);
  const shownCode = buyer.page.getByRole('region', { name: t('order.counter.buyerTitle') }).getByText(/^\d{4}$/);
  await expect(shownCode).toBeVisible();
  const code = (await shownCode.innerText()).trim();
  await shop.page.goto(`/shop/orders/${orderId}`);
  await button(shop.page, 'order.handover').click();
  const sheet = shop.page.getByRole('dialog');
  await sheet.getByRole('textbox').fill(code);
  await button(sheet, 'order.counter.confirm').click();
  await expect(button(shop.page, 'order.handover')).toHaveCount(0);

  await buyer.page.goto(`/app/orders/${orderId}`);
  await expectTimeline(buyer.page, ['placed', 'seller_accepted', 'ready_for_pickup', 'completed']);
  await expect(heading(buyer.page, t('order.timeline'))).toBeVisible();
});
