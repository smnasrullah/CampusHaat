// @vitest-environment jsdom
/** The four overviews: every number comes from the API, a quiet account gets designed empty states, never a blank chart. */
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setReduceEffects } from '@/lib/effects';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type AccountType, type Me } from '@/store/auth';
import { AdminHome } from './admin/AdminOverview';
import { DeliveryHome } from './delivery/DeliveryPages';
import { ShopOverview } from './shop/ShopOverview';
import { UserDashboard } from './user/UserDashboard';

const me = (account_type: AccountType): Me => ({
  id: 'u1', email: 'a@gmail.com', phone: '017', full_name: 'Mina Akter', username: null, status: 'active', account_type, approval_status: 'approved', must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
});
const days = (n: number, f: (i: number) => object) => Array.from({ length: n }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, ...f(i) }));
const server = setupServer(http.all('*/api/v1/*', () => HttpResponse.json([])));
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => setReduceEffects(true)); // the numbers are final at once
afterEach(() => { server.resetHandlers(); setReduceEffects(false); });
afterAll(() => server.close());
const as = (type: AccountType) => useAuth.setState({ me: me(type), token: 't', ready: true });

describe('the student overview', () => {
  const quiet = { counts: { active_orders: 0, listings_active: 0, posts_open: 0, contracts_active: 0, to_accept: 0, to_pay: 0, to_choose_courier: 0, proposals_waiting: 0, listings_attention: 0 }, active_orders: [], money_by_month: [], recent: [], selling: [], jobs: [] };
  it('says everything is done, and shows empty states, for a quiet account', async () => {
    as('user');
    server.use(http.get('*/api/v1/dashboard/user', () => HttpResponse.json(quiet)));
    renderApp(<UserDashboard />);
    expect(await screen.findByText('You are all caught up.')).toBeTruthy();
    expect(screen.getByText('Nothing finished yet')).toBeTruthy();
    expect(screen.getByText('No orders in progress')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sell' })).toBeTruthy();
  });

  it('points at waiting proposals and lists what is on sale and hiring', async () => {
    as('user');
    server.use(http.get('*/api/v1/dashboard/user', () => HttpResponse.json({
      ...quiet, counts: { ...quiet.counts, proposals_waiting: 2, listings_attention: 1 },
      selling: [{ id: 'l1', title: 'Atlas of Anatomy', price: '450.00', quantity: 1, views: 3 }],
      jobs: [{ id: 'p1', title: 'Thesis typesetting', proposals: 4, new_proposals: 2 }],
    })));
    renderApp(<UserDashboard />);
    expect((await screen.findByRole('link', { name: 'Proposals waiting for your answer: 2' })).getAttribute('href')).toBe('/app/posts');
    expect(screen.getByRole('link', { name: 'Listings that need attention: 1' }).getAttribute('href')).toBe('/app/listings?attention=1');
    expect(screen.getByRole('link', { name: /Atlas of Anatomy/ }).getAttribute('href')).toBe('/listing/l1');
    expect(screen.getByRole('link', { name: /Thesis typesetting/ }).getAttribute('href')).toBe('/jobs/p1');
  });

  it('turns real counts into next steps and shows an order with its progress', async () => {
    as('user');
    server.use(http.get('*/api/v1/dashboard/user', () => HttpResponse.json({
      ...quiet, counts: { ...quiet.counts, active_orders: 1, to_accept: 2, to_pay: 1 },
      active_orders: [{ id: 'o1', order_no: 'CH-0001', status: 'courier_assigned', as: 'buyer', items_total: '450.00', created_at: '2026-12-01T10:00:00Z' }],
      money_by_month: [{ month: '2026-12', bought: '450.00', sold: '0.00' }],
    })));
    renderApp(<UserDashboard />);
    expect(await screen.findByText('Orders waiting for your answer: 2')).toBeTruthy();
    expect(screen.getByText('Delivery fee to pay: 1')).toBeTruthy();
    expect(screen.queryByText('You are all caught up.')).toBeNull();
    const step = screen.getByText('On its way').closest('li');
    expect(step?.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('CH-0001')).toBeTruthy();
    expect(screen.getByRole('group', { name: /you bought for/i })).toBeTruthy();
  });
});

describe('the shop overview', () => {
  const body = { orders_by_status: { placed: 2, seller_accepted: 1 }, low_stock_limit: 3, low_stock_count: 2, low_stock: [{ id: 'l1', title: 'Gray Anatomy', quantity: 1 }, { id: 'l2', title: 'Stethoscope', quantity: 0 }], listings_active: 5,
    sales_by_day: days(30, (i) => ({ value: i === 29 ? '900.00' : '0.00' })), sales_30d: '900.00', orders_30d: 1, top_listings: [{ id: 'l1', title: 'Gray Anatomy', units: 2, revenue: '900.00' }] };
  it('shows the queue count, sales, what is running low and the best seller', async () => {
    as('shop');
    server.use(http.get('*/api/v1/dashboard/shop', () => HttpResponse.json(body)));
    renderApp(<ShopOverview />);
    expect(await screen.findByText('3 in progress', {}, { timeout: 14000 })).toBeTruthy();
    expect(screen.getByText('1 left')).toBeTruthy();
    expect(screen.getByText('Sold out')).toBeTruthy();
    expect(screen.getAllByText('৳900').length).toBeGreaterThan(0); // the KPI and the best seller
    expect(screen.getByText(/2 sold/)).toBeTruthy();
  });
  it('shows an empty chart state when nothing sold', async () => {
    as('shop');
    server.use(http.get('*/api/v1/dashboard/shop', () => HttpResponse.json({ ...body, orders_by_status: {}, low_stock: [], low_stock_count: 0, sales_by_day: days(30, () => ({ value: '0.00' })), sales_30d: '0.00', orders_30d: 0, top_listings: [] })));
    renderApp(<ShopOverview />);
    expect(await screen.findByText('No sales in 30 days', {}, { timeout: 14000 })).toBeTruthy();
    expect(screen.getByText('Every listing has enough stock')).toBeTruthy();
  });
});

describe('the delivery overview', () => {
  const dash = { available: true, rating: 4.5, rating_count: 8, completed_count: 8, rules_acknowledged: false, rules_current: 2, steps: { identity: 'approved', approval: 'approved' },
    active_job: { id: 'j1', order_no: 'CH-0007', status: 'picked_up_by_courier' }, earnings_by_week: [{ week: '2026-11-30', value: '300.00' }], earned: '300.00', paid: '100.00', pending: '200.00' };
  it('shows the active delivery with big controls, the earnings split and the account tracker', async () => {
    as('delivery');
    server.use(
      http.get('*/api/v1/dashboard/delivery', () => HttpResponse.json(dash)),
      http.get('*/api/v1/delivery/me', () => HttpResponse.json({ available: true, rating: 4.5, completed_count: 8, rules_version_ack: 1, rules_version_current: 2 })),
    );
    renderApp(<DeliveryHome />);
    expect(await screen.findByText('Your delivery now')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the delivery' }).getAttribute('href')).toBe('/delivery/jobs/j1');
    expect(screen.getByText('৳200')).toBeTruthy(); // to be paid to you
    expect(screen.getByText('Paid so far ৳100')).toBeTruthy();
    const account = screen.getByRole('region', { name: 'Your account' });
    expect(within(account).getByText('Verified')).toBeTruthy();
    expect(within(account).getByText('Read and accept them before you offer')).toBeTruthy();
  });
});

describe('the admin overview', () => {
  const dash = { signups_by_day: days(30, (i) => ({ user: i === 29 ? 3 : 0, delivery: 0, shop: 0 })), kyc_queue: { count: 2, oldest_hours: 5.2, median_hours: 3 }, orders_by_status: { placed: 1, completed: 2 },
    gmv_by_day: days(30, () => ({ value: '0.00' })), gmv_30d: '1200.00', gmv_total: '1200.00', fees: { collected: '240.00', paid_to_couriers: '180.00' }, reports_open: 1, support_open: 4 };
  it('leads with the numbers that need an admin, and keeps every queue one click away', async () => {
    as('admin');
    server.use(
      http.get('*/api/v1/admin/dashboard', () => HttpResponse.json(dash)),
      http.get('*/api/v1/admin/stats', () => HttpResponse.json({ kyc_pending: 2, payments_to_verify: 5, reports_open: 1, refunds_pending: 0 })),
    );
    renderApp(<AdminHome />);
    expect(await screen.findByText('oldest 5 h')).toBeTruthy();
    expect(screen.getByText('4 support chats open')).toBeTruthy();
    expect(screen.getByText('paid to couriers ৳180')).toBeTruthy();
    expect(screen.getByText('3 in all')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('link', { name: /Payments to verify/ }).getAttribute('href')).toBe('/admin/payments'));
    expect(screen.getByRole('link', { name: /Refunds/ }).getAttribute('href')).toBe('/admin/refunds'); // zero is still listed
  });
  it('says so when nothing has happened yet', async () => {
    as('admin');
    server.use(http.get('*/api/v1/admin/dashboard', () => HttpResponse.json({ ...dash, signups_by_day: days(30, () => ({ user: 0, delivery: 0, shop: 0 })), kyc_queue: { count: 0, oldest_hours: null, median_hours: null }, orders_by_status: {}, gmv_30d: '0.00', gmv_total: '0.00', fees: { collected: '0.00', paid_to_couriers: '0.00' }, reports_open: 0, support_open: 0 })));
    renderApp(<AdminHome />);
    expect(await screen.findByText('No new accounts')).toBeTruthy();
    expect(screen.getByText('No finished orders yet')).toBeTruthy();
    expect(screen.getByText('No orders yet')).toBeTruthy();
    expect(screen.getByText('nobody is waiting')).toBeTruthy();
  });
});
