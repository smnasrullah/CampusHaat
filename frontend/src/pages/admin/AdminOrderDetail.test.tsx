// @vitest-environment jsdom
/** Admin order detail: timeline in order, payments, refunds, and only the actions the order's state allows. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminOrderDetail, AdminOrders } from './AdminPages';

const server = setupServer();
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const OID = '11111111-2222-3333-4444-555555555555';
const order = (status: string) => ({
  id: OID, order_no: 'CH-2412-0042', buyer_id: 'b1', seller_id: 's1', shop_id: null, courier_id: 'c1', status, fulfillment: 'delivery',
  item_payment_method: 'cod', items_total: '450.00', delivery_fee: '60.00', commission_percent: '5', released_at: null, pickup_area_id: null, drop_area_id: null,
  buyer_note: null, selected_offer_id: null, created_at: '2026-12-08T10:00:00Z', items: [],
  events: [
    { from_status: null, to_status: 'placed', note: null, created_at: '2026-12-08T10:00:00Z' },
    { from_status: 'fee_verifying', to_status: 'courier_assigned', note: 'payment verified', created_at: '2026-12-08T11:00:00Z' },
  ],
});
const detail = (status: string) => ({
  order: order(status), held: '60.00', refunds: [],
  payments: [{
    id: 'p1', order_id: OID, purpose: 'delivery_fee', method: 'bkash', amount: '60.00', fee_amount: '60.00', items_amount: '0.00', trx_id: 'BK0000NEW1',
    status: 'verified', reject_reason: null, verified_at: '2026-12-08T11:00:00Z', created_at: '2026-12-08T10:30:00Z', channel: 'manual', gateway_status: null,
    order_no: 'CH-2412-0042', payer_name: 'Rahim Uddin', earlier_rejections: [],
  }],
});

function show() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/admin/orders/${OID}`]}><Routes><Route path="/admin/orders/:id" element={<AdminOrderDetail />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}

setupDom();
beforeAll(async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  server.listen({ onUnhandledFrame: 'error' });
  await i18n.changeLanguage('en');
});
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('AdminOrderDetail', () => {
  it('shows the timeline in order, the payment and what is held', async () => {
    server.use(http.get(`*/api/v1/admin/orders/${OID}`, () => HttpResponse.json(detail('delivered'))));
    show();
    expect(await screen.findByRole('heading', { name: /CH-2412-0042/ })).toBeTruthy();
    const steps = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
    const placed = steps.findIndex((s) => s.includes(i18n.t('order.status.placed')));
    const verified = steps.findIndex((s) => s.includes(i18n.t('order.note.paymentVerified')));
    expect(placed).toBeGreaterThanOrEqual(0);
    expect(verified).toBeGreaterThan(placed);
    expect(screen.getAllByText('BK0000NEW1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rahim Uddin').length).toBeGreaterThan(0);
    expect(screen.getByText(i18n.t('admin.held'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: i18n.t('admin.completeOrder') })).toBeNull();
  });

  it('offers "complete" only on a disputed order', async () => {
    server.use(http.get(`*/api/v1/admin/orders/${OID}`, () => HttpResponse.json(detail('disputed'))));
    show();
    const [button] = await screen.findAllByRole('button', { name: i18n.t('admin.completeOrder') });
    await userEvent.click(button);
    expect(await screen.findByText(i18n.t('admin.completeOrderHint'))).toBeTruthy();
    expect(i18n.exists('admin.completeOrderHint')).toBe(true);
  });

  it('is reached from the order number in the orders list', async () => {
    server.use(http.get('*/api/v1/admin/orders', () => HttpResponse.json([order('delivered')])));
    renderApp(<AdminOrders />);
    const [link] = await screen.findAllByRole('link', { name: 'CH-2412-0042' });
    expect(link.getAttribute('href')).toBe(`/admin/orders/${OID}`);
  });
});
