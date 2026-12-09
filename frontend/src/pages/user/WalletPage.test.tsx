// @vitest-environment jsdom
/** Wallet: payouts, and a payout that did not arrive says so (never why: an admin's reason may be internal). */
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { WalletPage } from './WalletPage';

const payout = { id: 'p1', payee_id: 'me', payee_kind: 'seller', amount: '300.00', method: 'bkash', status: 'paid', trx_id: 'PAYOUT0001', paid_at: '2026-12-06T10:00:00Z', failed_at: null };
const server = setupServer(
  http.get('*/api/v1/wallet', () => HttpResponse.json({
    courier_balance: '0.00', seller_balance: '300.00', payout_minimum: '100.00', payout_account: { method: 'bkash', number: '017•••678', confirmed_at: '2026-12-01T00:00:00Z' },
    payouts: [{ ...payout, id: 'p2', trx_id: 'PAYOUT0002', status: 'failed', failed_at: '2026-12-07T10:00:00Z' }, payout],
  })),
);
setupDom();
beforeAll(async () => { server.listen({ onUnhandledFrame: 'bypass' }); await i18n.changeLanguage('en'); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('wallet payouts', () => {
  it('marks the payout that did not arrive', async () => {
    renderApp(<WalletPage />);
    const failed = (await screen.findByText(/PAYOUT0002/)).parentElement!.parentElement!;
    expect(failed.textContent).toContain('Not received');
    const paid = screen.getByText(/PAYOUT0001/).parentElement!.parentElement!;
    expect(paid.textContent).not.toContain('Not received');
  });
});
