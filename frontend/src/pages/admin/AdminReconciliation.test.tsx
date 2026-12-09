// @vitest-environment jsdom
/** Reconciliation: each issue in words and linked to its record; the escrow difference; ?item= marks a row. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n, { taka } from '@/i18n';
import auditBn from '@/i18n/audit.bn.json';
import auditEn from '@/i18n/audit.en.json';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminPayouts, AdminReconciliation, AdminRefunds } from './AdminPages';

const server = setupServer();
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const OID = '11111111-2222-3333-4444-555555555555';
const PO = '22222222-3333-4444-5555-666666666666';
const RF = '33333333-4444-5555-6666-777777777777';
const REPORT = {
  generated_at: '2026-12-09T10:00:00Z', ok: false, verified_payments: '500.00', payouts_paid: '100.00', refunds_paid: '0.00',
  expected_escrow: '400.00', escrow_balance: '340.00', total_debit: '0', total_credit: '0', balances_by_kind: {}, accounts: [],
  issues: [
    { code: 'finished_order_holds_money', ref: 'CH-2412-0042', detail: '60.00', target: { type: 'order', id: OID } },
    { code: 'payout_reversal_not_posted', ref: PO, detail: null, target: { type: 'payout', id: PO } },
    { code: 'refund_not_posted', ref: RF, detail: null, target: { type: 'refund', id: RF } },
    { code: 'negative_balance', ref: 'courier_payable:abc', detail: '-5.00', target: { type: 'ledger_account', id: 'acc1' } },
    { code: 'escrow_mismatch', ref: null, detail: 'ledger 340.00 expected 400.00', target: null },
  ],
};
const CODES = ['unbalanced_transaction', 'ledger_unbalanced', 'negative_balance', 'escrow_mismatch', 'payment_not_posted', 'payout_not_posted',
  'payout_reversal_not_posted', 'refund_not_posted', 'finished_order_holds_money', 'cancelled_order_without_refund'];

setupDom();
beforeAll(async () => { server.listen({ onUnhandledFrame: 'error' }); await i18n.changeLanguage('en'); });
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('AdminReconciliation', () => {
  it('says each issue in words and links it to its record', async () => {
    server.use(http.get('*/api/v1/admin/reconciliation', () => HttpResponse.json(REPORT)));
    renderApp(<AdminReconciliation />);
    const href = async (code: string) => {
      const [cell] = await screen.findAllByText(i18n.t(`admin.recon.issue.${code}`));
      return within(cell.closest<HTMLElement>('tr, li')!).queryByRole('link')?.getAttribute('href') ?? null;
    };
    expect(await href('finished_order_holds_money')).toBe(`/admin/orders/${OID}`);
    expect(await href('payout_reversal_not_posted')).toBe(`/admin/payouts?item=${PO}`);
    expect(await href('refund_not_posted')).toBe(`/admin/refunds?item=${RF}`);
    expect(await href('negative_balance')).toBeNull();  // no page for a ledger account
    expect(await href('escrow_mismatch')).toBeNull();
  });

  it('shows the escrow difference', async () => {
    server.use(http.get('*/api/v1/admin/reconciliation', () => HttpResponse.json(REPORT)));
    renderApp(<AdminReconciliation />);
    expect(await screen.findByText(i18n.t('admin.recon.difference', { amount: taka(-60) }))).toBeTruthy();
  });

  it('has words for every issue code in both languages', () => {
    for (const code of CODES) {
      expect((auditEn.admin.recon as { issue: Record<string, string> }).issue[code], code).toBeTruthy();
      expect((auditBn.admin.recon as { issue: Record<string, string> }).issue[code], code).toBeTruthy();
    }
  });
});

describe('?item= marks a row', () => {
  it('marks the payout the link points at', async () => {
    const row = (id: string, trx: string) => ({ id, payee_id: 'x', payee_kind: 'courier', amount: '60.00', method: 'bkash', status: 'paid', trx_id: trx, paid_at: '2026-12-08T10:00:00Z', failed_at: null, failed_reason: null });
    server.use(
      http.get('*/api/v1/admin/payouts/due', () => HttpResponse.json([])),
      http.get('*/api/v1/admin/payouts', () => HttpResponse.json([row('other', 'BPOTHER001'), row(PO, 'BPTARGET01')])),
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[`/admin/payouts?item=${PO}`]}><AdminPayouts /></MemoryRouter>
      </QueryClientProvider>,
    );
    const marked = (await screen.findAllByText(/BPTARGET01/)).map((e) => e.closest('tr, li')!);
    expect(marked.every((r) => r.getAttribute('aria-current') === 'true')).toBe(true);
    const other = screen.getAllByText(/BPOTHER001/).map((e) => e.closest('tr, li')!);
    expect(other.some((r) => r.getAttribute('aria-current') === 'true')).toBe(false);
  });

  it('a link to one refund lists every status, so the refund is there whatever its state', async () => {
    const asked: (string | null)[] = [];
    server.use(http.get('*/api/v1/admin/refunds', ({ request }) => { asked.push(new URL(request.url).searchParams.get('status')); return HttpResponse.json([]); }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[`/admin/refunds?item=${RF}`]}><AdminRefunds /></MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText(i18n.t('admin.empty.refunds'));
    expect(asked).toEqual([null]);
  });
});
