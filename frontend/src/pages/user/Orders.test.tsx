// @vitest-environment jsdom
/** Orders: status filters kept in the address, and no second review form for what was already reviewed. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Navigate, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { OrderDetailPage, OrdersList } from './OrderPages';

const order = (id: string, status: string, title: string) => ({
  id, order_no: `CH-${id}`, buyer_id: 'u1', seller_id: 'u2', shop_id: null, courier_id: null, status, fulfillment: 'pickup', item_payment_method: 'cash_at_pickup', items_total: '450.00', delivery_fee: '0.00',
  commission_percent: '0', released_at: null, pickup_area_id: null, drop_area_id: null, buyer_note: null, selected_offer_id: null, created_at: '2026-12-01T10:00:00Z',
  items: [{ listing_id: 'l1', title_snapshot: title, unit_price: '450.00', quantity: 1 }], events: [{ from_status: null, to_status: 'placed', note: null, created_at: '2026-12-01T10:00:00Z' }],
});
const server = setupServer(
  http.get('*/api/v1/orders', () => HttpResponse.json([order('1', 'ready_for_pickup', 'Atlas'), order('2', 'completed', 'Stethoscope'), order('3', 'cancelled', 'Calculator')])),
  http.get('*/api/v1/orders/2', () => HttpResponse.json(order('2', 'completed', 'Stethoscope'))),
  http.get('*/api/v1/reviews/mine', () => HttpResponse.json([{ id: 'r1', context: 'order', context_id: '2', rating: 4, comment: 'Quick', reviewee_name: 'Rafi', reviewee_role: 'seller', about: 'CH-2', created_at: '2026-12-02T10:00:00Z' }])),
  http.all('*/api/v1/*', () => HttpResponse.json({ amount_due: '0', refunds: [], payments: [] })),
);
const detail = (id: string) => <Routes><Route path="/" element={<Navigate to={`/app/orders/${id}`} replace />} /><Route path="/app/orders/:id" element={<OrderDetailPage />} /></Routes>;
setupDom();
beforeAll(() => { server.listen({ onUnhandledFrame: 'bypass' }); useAuth.setState({ me: { id: 'u1', account_type: 'user' } as Me, token: 't', ready: true }); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('my orders', () => {
  it('narrows the list by where the order stands', async () => {
    const user = userEvent.setup();
    renderApp(<OrdersList />);
    expect(await screen.findByText('Atlas')).toBeTruthy();
    const chips = screen.getByRole('group', { name: 'Filter by status' });
    await user.click(within(chips).getByRole('button', { name: /Completed/ }));
    expect(screen.queryByText('Atlas')).toBeNull();
    expect(screen.getByText('Stethoscope')).toBeTruthy();
    await user.click(within(chips).getByRole('button', { name: /Needs you/ }));
    expect(screen.getByText('Atlas')).toBeTruthy();
    expect(screen.queryByText('Stethoscope')).toBeNull();
  });

  it('shows the review already given instead of asking again', async () => {
    renderApp(detail('2'));
    expect(await screen.findByText('Quick')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  });

  it('asks before cancelling an order', async () => {
    const user = userEvent.setup();
    let cancelled = 0;
    server.use(
      http.get('*/api/v1/orders/1', () => HttpResponse.json(order('1', 'ready_for_pickup', 'Atlas'))),
      http.post('*/api/v1/orders/1/cancel', () => { cancelled += 1; return HttpResponse.json(order('1', 'cancelled', 'Atlas')); }),
    );
    renderApp(detail('1'));
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
    expect(cancelled).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Yes, cancel the order' }));
    await vi.waitFor(() => expect(cancelled).toBe(1));
  });
});
