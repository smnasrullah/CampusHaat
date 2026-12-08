// @vitest-environment jsdom
/** The job screen: one next action, a handoff with proof, and taps that survive having no signal. */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { courierQueue } from '@/lib/courierQueue';
import { setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { DeliveryJob } from './Job';

const order = (status: string) => ({
  id: 'o1', order_no: 'CH-AAAA', buyer_id: 'b', seller_id: 's', shop_id: null, courier_id: 'me', status, fulfillment: 'delivery', item_payment_method: 'cod',
  items_total: '450.00', delivery_fee: '60.00', commission_percent: '10.00', released_at: null, pickup_area_id: null, drop_area_id: null, buyer_note: null,
  selected_offer_id: 'f', created_at: '2026-12-08T10:00:00Z', items: [{ listing_id: 'l', title_snapshot: 'Atlas', unit_price: '450.00', quantity: 1 }], events: [], courier_net: '54.00',
});
const server = setupServer(http.get('*/api/v1/areas', () => HttpResponse.json([])));
const at = (status: string) => server.use(http.get('*/api/v1/orders/o1', () => HttpResponse.json(order(status))));
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/delivery/jobs/o1']}><Routes><Route path="/delivery/jobs/:id" element={<DeliveryJob />} /></Routes></MemoryRouter>
  </QueryClientProvider>,
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => { useAuth.setState({ me: { id: 'me', account_type: 'delivery' } as Me }); courierQueue.clearAll(); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('a delivery', () => {
  it('offers exactly the next step, and what the job earns', async () => {
    at('picked_up_by_courier');
    show();
    expect(await screen.findByRole('button', { name: 'On my way' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I picked it up' })).toBeNull();
    expect(screen.getByText('৳54')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show delivery address' })).toBeTruthy();
  });

  it('does not let me set off before the fee is verified', async () => {
    at('awaiting_fee_payment');
    show();
    expect(await screen.findByText(/Do not set off/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show delivery address' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Message buyer and seller' })).toBeNull();
  });

  it('keeps the tap and says so when the network fails', async () => {
    at('courier_assigned');
    server.use(http.post('*/api/v1/orders/o1/courier/picked-up', () => HttpResponse.error()));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'I picked it up' }));
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    expect(await screen.findByText(/Saved on this phone|Sending/)).toBeTruthy();
    expect(courierQueue.pending('me')).toEqual([{ orderId: 'o1', step: 'picked-up' }]);
    expect(screen.getByRole('button', { name: 'On my way' })).toBeTruthy(); // goes on working
  });

  it('delivers with the code, never without a proof', async () => {
    at('out_for_delivery');
    const sent: unknown[] = [];
    server.use(http.post('*/api/v1/orders/o1/courier/delivered', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(order('delivered')); }));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Mark delivered' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delivery' }));
    expect(screen.getByText('Enter the 4 digits.')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: /4-digit code/ }), '4821');
    await user.click(screen.getByRole('button', { name: 'Confirm delivery' }));
    await waitFor(() => expect(sent).toEqual([{ code: '4821' }]));
  });
});
