// @vitest-environment jsdom
/** The shop's counter: where each order sits, what each button asks first and what it sends. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { ShopQueue } from './Queue';

const order = (n: string, status: string, over: object = {}) => ({
  id: n, order_no: `CH-${n}`, status, fulfillment: 'pickup', shop_id: 's1', items_total: '450.00', created_at: new Date().toISOString(), buyer_first_name: 'Rafi',
  items: [{ listing_id: 'l1', title_snapshot: 'Anatomy atlas', unit_price: '450.00', quantity: 1 }], events: [], ...over,
});
const queue = [
  order('NEW', 'placed', { created_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }),
  order('PREP', 'seller_accepted'),
  order('PREP2', 'seller_accepted', { items: [{ listing_id: 'l1', title_snapshot: 'Anatomy atlas', unit_price: '450.00', quantity: 2 }] }),
  order('READY', 'ready_for_pickup'),
  order('ROAD', 'out_for_delivery', { fulfillment: 'delivery' }),
];
const sent: string[] = [];
const server = setupServer(
  http.get('*/api/v1/shop/queue', () => HttpResponse.json({ orders: queue, accept_within_minutes: 60 })),
  http.post('*/api/v1/orders/:id/:action', async ({ params, request }) => { sent.push(`${params.id} ${params.action} ${await request.text()}`.trim()); return HttpResponse.json({}); }),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => { server.resetHandlers(); sent.length = 0; });
afterAll(() => server.close());

const column = async (name: string) => (await screen.findByRole('region', { name: new RegExp(name) }));
const card = async (no: string) => (await screen.findByText(`CH-${no}`)).closest('li')!;

describe('the order queue', () => {
  it('puts every open order in its column, and says a new one is late', async () => {
    renderApp(<ShopQueue />);
    for (const [name, nos] of [['New', ['NEW']], ['Preparing', ['PREP', 'PREP2']], ['Ready for pickup', ['READY']], ['Delivery', ['ROAD']]] as const) {
      const col = await column(`^${name}`);
      for (const no of nos) expect(within(col).getByText(`CH-${no}`), no).toBeTruthy();
    }
    expect(within(await card('NEW')).getByText(/Late by/)).toBeTruthy();
  });

  it('shows one stage when asked', async () => {
    renderApp(<ShopQueue stage="ready" />);
    expect(await screen.findByText('CH-READY')).toBeTruthy();
    expect(screen.queryByText('CH-NEW')).toBeNull();
  });

  it('asks before accepting', async () => {
    const user = userEvent.setup();
    renderApp(<ShopQueue />);
    await user.click(within(await card('NEW')).getByRole('button', { name: 'Accept' }));
    expect(sent).toEqual([]);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(sent).toEqual(['NEW accept']));
  });

  it('refuses to reject without a reason', async () => {
    const user = userEvent.setup();
    renderApp(<ShopQueue />);
    await user.click(within(await card('NEW')).getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Reject order' }));
    expect(sent).toEqual([]);
    expect(within(dialog).getByText('Write a short reason.')).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox'), 'Out of stock');
    await user.click(within(dialog).getByRole('button', { name: 'Reject order' }));
    await waitFor(() => expect(sent).toEqual(['NEW reject {"reason":"Out of stock"}']));
  });

  it('tells the buyer when it is ready, after asking', async () => {
    const user = userEvent.setup();
    renderApp(<ShopQueue />);
    await user.click(within(await card('PREP')).getByRole('button', { name: 'Ready' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ready' }));
    await waitFor(() => expect(sent).toEqual(['PREP ready']));
  });

  it('hands over with the code the buyer shows', async () => {
    const user = userEvent.setup();
    renderApp(<ShopQueue />);
    await user.click(within(await card('READY')).getByRole('button', { name: 'Hand over' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), '4821');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm handover' }));
    await waitFor(() => expect(sent).toEqual(['READY handover {"code":"4821"}']));
  });

  it('adds up the pick list by item', async () => {
    const user = userEvent.setup();
    window.print = () => {};
    renderApp(<ShopQueue />);
    await user.click(await screen.findByRole('button', { name: 'Print pick list' }));
    const sheet = document.querySelector('.print-sheet')!;
    expect(sheet.textContent).toContain('Anatomy atlas');
    expect(sheet.querySelector('[data-quantity]')!.textContent).toBe('3');
    expect(sheet.textContent).toContain('CH-PREP, CH-PREP2');
  });
});
