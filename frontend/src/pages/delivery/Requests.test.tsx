// @vitest-environment jsdom
/** The requests screen: why it is empty, what blocks an offer, and where each of my offers stands. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { DeliveryOffers } from './Offers';
import { DeliveryRequests } from './Requests';

const me = { available: true, on_duty: true, rating: 0, completed_count: 0, vehicle: 'bicycle', base_area_id: 'dhaka', service_area_ids: ['dhaka'], work_days: [], work_start: null, work_end: null, rules_version_ack: 1, rules_version_current: 1 };
const request = { id: 'o1', order_no: 'CH-AAAA', status: 'awaiting_courier_selection', fulfillment: 'delivery', item_payment_method: 'cod', items_total: '450.00', pickup_area_id: 'dhaka', drop_area_id: 'dhaka', created_at: '2026-12-08T10:00:00Z', items: [{ title_snapshot: 'Atlas of Anatomy', quantity: 2 }], categories: [{ name_en: 'Medical books', name_bn: 'মেডিকেল বই' }], my_offer: null, fee_hint: { low: '50.00', high: '70.00' } };
const sent: unknown[] = [];
const server = setupServer(
  http.get('*/api/v1/areas', () => HttpResponse.json([{ id: 'dhaka', name_en: 'Dhaka', name_bn: 'ঢাকা', level: 2, parent_id: null }])),
);
const world = (mine: object = {}, rows: object[] = [request]) => server.use(
  http.get('*/api/v1/delivery/me', () => HttpResponse.json({ ...me, ...mine })),
  http.get('*/api/v1/delivery/requests', () => HttpResponse.json(rows)),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); sent.length = 0; });
afterAll(() => server.close());

describe('requests', () => {
  it('shows the route, the count, the kind and what others were paid', async () => {
    world();
    renderApp(<DeliveryRequests />);
    expect(await screen.findByText('Atlas of Anatomy × 2')).toBeTruthy();
    expect(screen.getByText('Medical books')).toBeTruthy();
    expect(screen.getByText(/Usually ৳50–৳70/)).toBeTruthy();
  });

  it('refuses a bad fee before it is sent, then sends a good offer', async () => {
    world();
    server.use(http.post('*/api/v1/delivery/requests/o1/offer', async ({ request: r }) => { sent.push(await r.json()); return HttpResponse.json({}, { status: 201 }); }));
    const user = userEvent.setup();
    renderApp(<DeliveryRequests />);
    await user.click(await screen.findByRole('button', { name: 'Send offer' }));
    await user.type(screen.getByRole('textbox', { name: 'Your fee (৳)' }), '0');
    await user.type(screen.getByRole('textbox', { name: 'Time needed (minutes)' }), '45');
    await user.click(screen.getByRole('button', { name: 'Send this offer' }));
    expect(screen.getByText('Enter a fee above ৳0, with at most two decimals.')).toBeTruthy();
    expect(sent).toEqual([]);
    await user.clear(screen.getByRole('textbox', { name: 'Your fee (৳)' }));
    await user.type(screen.getByRole('textbox', { name: 'Your fee (৳)' }), '65');
    await user.click(screen.getByRole('button', { name: 'Send this offer' }));
    await waitFor(() => expect(sent).toEqual([{ fee: '65', eta_minutes: 45, note: null }]));
  });

  it('says where my offer stands and lets me take it back', async () => {
    world({}, [{ ...request, my_offer: { id: 'f1', fee: '60.00', eta_minutes: 45, note: null, state: 'sent' } }]);
    renderApp(<DeliveryRequests />);
    expect(await screen.findByText(/Offer sent/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change offer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeTruthy();
  });

  it('blocks offers until the rules are accepted, with the way to accept them', async () => {
    world({ rules_version_ack: 1, rules_version_current: 2 });
    renderApp(<DeliveryRequests />);
    expect((await screen.findByRole('link', { name: 'Read the rules' })).getAttribute('href')).toBe('/delivery/rules');
    expect(await screen.findByRole('button', { name: 'Send offer' })).toHaveProperty('disabled', true);
  });

  it('never leaves an unexplained empty list when I am off', async () => {
    world({ available: false, on_duty: false }, []);
    renderApp(<DeliveryRequests />);
    expect(await screen.findByText('You are unavailable')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch me on' })).toBeTruthy();
  });

  it('says so when I am on but outside my hours', async () => {
    world({ on_duty: false, work_start: '09:00', work_end: '18:00' }, []);
    renderApp(<DeliveryRequests />);
    expect(await screen.findByText('Outside your working hours')).toBeTruthy();
  });
});

describe('my offers', () => {
  it('lists each offer with its outcome; a selected one opens the job', async () => {
    server.use(http.get('*/api/v1/delivery/offers', () => HttpResponse.json([
      { id: 'f1', order_id: 'o1', order_no: 'CH-AAAA', fee: '60.00', eta_minutes: 45, note: null, state: 'selected', pickup_area_id: 'dhaka', drop_area_id: 'dhaka', items: [{ title_snapshot: 'Atlas', quantity: 1 }], created_at: '2026-12-08T10:00:00Z' },
      { id: 'f2', order_id: 'o2', order_no: 'CH-BBBB', fee: '80.00', eta_minutes: 60, note: null, state: 'not_picked', pickup_area_id: 'dhaka', drop_area_id: 'dhaka', items: [{ title_snapshot: 'Scope', quantity: 1 }], created_at: '2026-12-08T09:00:00Z' },
    ])));
    renderApp(<DeliveryOffers />);
    expect(await screen.findByText('Chosen')).toBeTruthy();
    expect(screen.getByText('Not chosen')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the delivery' }).getAttribute('href')).toBe('/delivery/jobs/o1');
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });
});
