// @vitest-environment jsdom
/** Admin payment queue: whose payment, for which order, how long it has waited, and what was rejected before. */
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminPayments } from './AdminPages';
import { ageLabel } from './shared';

const server = setupServer();
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const OID = '11111111-2222-3333-4444-555555555555';
const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1', order_id: OID, purpose: 'delivery_fee', method: 'bkash', amount: '60.00', fee_amount: '60.00', items_amount: '0.00', trx_id: 'BK0000NEW1',
  status: 'submitted', reject_reason: null, verified_at: null, created_at: new Date(Date.now() - 3 * 3600_000).toISOString(), channel: 'manual', gateway_status: null,
  order_no: 'CH-2412-0042', payer_name: 'Rahim Uddin', earlier_rejections: [], ...over,
});

setupDom();
beforeAll(async () => { server.listen({ onUnhandledFrame: 'error' }); await i18n.changeLanguage('en'); });
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('AdminPayments queue', () => {
  it('shows the payer, the order as a link, and how long the payment has waited', async () => {
    server.use(http.get('*/api/v1/admin/payments', () => HttpResponse.json([row()])));
    renderApp(<AdminPayments />);
    const link = await screen.findByRole('link', { name: 'CH-2412-0042' });
    expect(link.getAttribute('href')).toBe(`/admin/orders/${OID}`);
    const tr = link.closest<HTMLElement>('tr, li')!;  // table on wide screens, cards on narrow ones
    expect(within(tr).getByText('Rahim Uddin')).toBeTruthy();
    expect(within(tr).getByText('3 hours ago')).toBeTruthy();
    expect(within(tr).queryByText(/Rejected before/)).toBeNull();
  });

  it('warns when a TrxID on the same order was rejected before', async () => {
    server.use(http.get('*/api/v1/admin/payments', () => HttpResponse.json([
      row({ earlier_rejections: [{ trx_id: 'BKREJECT01', reason: 'TrxID not found', at: '2026-12-01T10:00:00Z' }] }),
    ])));
    renderApp(<AdminPayments />);
    expect(await screen.findByText('Rejected before: BKREJECT01')).toBeTruthy();
  });
});

describe('ageLabel', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  it('counts whole minutes, hours and days in the current language', () => {
    expect(ageLabel('2026-12-09T11:55:00Z', now, 'en')).toBe('5 minutes ago');
    expect(ageLabel('2026-12-09T09:00:00Z', now, 'en')).toBe('3 hours ago');
    expect(ageLabel('2026-12-07T12:00:00Z', now, 'en')).toBe('2 days ago');
    expect(ageLabel('2026-12-09T12:00:00Z', now, 'en')).toBe('0 minutes ago');
    expect(ageLabel('2026-12-09T09:00:00Z', now, 'bn')).toMatch(/৩/);
  });
});
