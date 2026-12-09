// @vitest-environment jsdom
/** Earnings: the four figures, each delivery net of the platform's share, and payouts with their transaction ids. */
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { DeliveryEarnings } from './Earnings';

const earnings = {
  earned: '540.00', pending: '440.00', held: '90.00', paid: '100.00', rating: 4.5, completed_count: 3,
  jobs: [{ order_id: 'o1', order_no: 'CH-AAAA', completed_at: '2026-12-07T10:00:00Z', fee: '600.00', platform_cut: '60.00', net: '540.00' }],
  payouts: [{ id: 'p1', payee_id: 'me', payee_kind: 'courier', amount: '100.00', method: 'bkash', status: 'paid', trx_id: 'PAYOUT0001', paid_at: '2026-12-06T10:00:00Z' }],
};
const server = setupServer(
  http.get('*/api/v1/delivery/earnings', () => HttpResponse.json(earnings)),
  http.get('*/api/v1/wallet', () => HttpResponse.json({ courier_balance: '440.00', seller_balance: '0.00', payout_minimum: '100.00', payout_account: { method: 'bkash', number: '017•••678', confirmed_at: '2026-12-01T00:00:00Z' }, payouts: [] })),
  http.get('*/api/v1/dashboard/delivery', () => HttpResponse.json({ earnings_by_week: [] })),
  http.get('*/api/v1/me/verification', () => HttpResponse.json({ methods: [] })),
  http.get('*/api/v1/auth/methods', () => HttpResponse.json({ methods: [] })),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('courier earnings', () => {
  it('shows the figures and each delivery with the platform share', async () => {
    renderApp(<DeliveryEarnings />);
    expect(await screen.findByText('Fee ৳600 · platform ৳60', { exact: false })).toBeTruthy();
    expect(screen.getByText('৳440')).toBeTruthy();
    expect(screen.getByText('৳90')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'CH-AAAA' }).getAttribute('href')).toBe('/delivery/jobs/o1');
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeTruthy();
  });

  it('lists payouts with transaction id on the Paid tab', async () => {
    renderApp(<DeliveryEarnings view="paid" />);
    expect(await screen.findByText(/PAYOUT0001/)).toBeTruthy();
  });

  it('says when a payout did not arrive', async () => {
    server.use(http.get('*/api/v1/delivery/earnings', () => HttpResponse.json({
      ...earnings, payouts: [{ ...earnings.payouts[0], id: 'p2', trx_id: 'PAYOUT0002', status: 'failed', failed_at: '2026-12-07T10:00:00Z' }],
    })));
    renderApp(<DeliveryEarnings view="paid" />);
    const row = (await screen.findByText(/PAYOUT0002/)).closest('li')!;
    expect(row.textContent).toContain('Not received');
  });
});
