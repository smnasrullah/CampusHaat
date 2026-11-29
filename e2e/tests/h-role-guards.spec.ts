/** Consoles and their data are closed to other roles; a courier's areas are for that courier and admins only. */
import { json, refused } from '../support/api.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { heading } from '../support/ui.ts';

const ADMIN_ROUTES = ['/admin/stats', '/admin/users', '/admin/kyc', '/admin/roles/pending', '/admin/orders', '/admin/payments', '/admin/payouts/due', '/admin/audit-logs'];

test('a student cannot open another console or call its API', async ({ actors }) => {
  const user = await actors.verified();
  for (const path of ['/admin', '/admin/users', '/delivery', '/delivery/requests', '/shop']) {
    await user.page.goto(path);
    await expect(user.page, path).toHaveURL(/\/app$/);
  }
  await expect(heading(user.page, t('admin.console'))).toHaveCount(0);
  for (const path of [...ADMIN_ROUTES, '/delivery/requests', '/delivery/me']) await refused(user.api.get(path), 403, 'role_required');

  const guest = await actors.guest();
  await guest.page.goto('/admin');
  await expect(guest.page).toHaveURL(/\/login\?next=%2Fadmin$/);
  await refused(guest.api.get('/admin/users'), 401, 'not_authenticated');
});

test("a courier sees only their own areas and the work inside them", async ({ actors }) => {
  const [seller, buyer, dhaka, chattogram] = await Promise.all([
    actors.verified('Seller'), actors.verified('Buyer'), actors.courier('Dhaka', ['Dhaka']), actors.courier('Port', ['Chattogram']),
  ]);
  const listing = await seller.api.createListing(); // picked up in Dhaka, dropped in Dhaka
  const order = await buyer.api.placeOrder(listing.id);
  await json(seller.api.post(`/orders/${order.id}/accept`));

  const requests = async (c: typeof dhaka) => (await json<{ id: string }[]>(c.api.get('/delivery/requests'))).map((o) => o.id);
  expect(await requests(dhaka)).toContain(order.id);
  expect(await requests(chattogram)).not.toContain(order.id);
  await chattogram.page.goto('/delivery/requests');
  await expect(heading(chattogram.page, t('delivery.requests'))).toBeVisible();
  await expect(chattogram.page.getByText(listing.title)).toHaveCount(0);

  const areas = async (c: typeof dhaka) => (await json<{ service_area_ids: string[] }>(c.api.get('/delivery/me'))).service_area_ids;
  expect(await areas(dhaka)).toEqual([await dhaka.api.districtId('Dhaka')]);
  expect(await areas(chattogram)).toEqual([await chattogram.api.districtId('Chattogram')]);

  // nothing that carries other couriers' areas is open to a courier: admin lists, offers, the order, public profiles
  await refused(chattogram.api.get('/admin/roles/pending'), 403, 'role_required');
  await refused(chattogram.api.get('/admin/users'), 403, 'role_required');
  await refused(chattogram.api.get(`/orders/${order.id}`), 403, 'not_order_participant');
  await refused(chattogram.api.get(`/orders/${order.id}/offers`), 403, 'not_order_participant');
  const profile = await json(chattogram.api.get(`/users/${dhaka.id}`));
  expect(JSON.stringify(profile)).not.toContain('area');

  await chattogram.page.goto('/admin');
  await expect(chattogram.page).toHaveURL(/\/app$/);
});
