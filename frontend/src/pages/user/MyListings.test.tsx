// @vitest-environment jsdom
/** My listings: what a seller sees about their own posts and what each button sends to the API. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setReduceEffects } from '@/lib/effects';
import { dismissToast, toastStore } from '@/lib/toast';
import { renderApp, setupDom } from '@/test/setup';
import { MyListingsPage } from './MyListings';

const row = (over: object) => ({
  id: '11111111-1111-1111-1111-111111111111', seller_id: 'u1', shop_id: null, kind: 'book', category_id: null, title: 'Anatomy atlas', description: '', condition: 'good', price: '450.00', quantity: 2,
  status: 'active', institution_id: null, department: null, course_code: null, area_id: null, author: null, isbn: null, edition: null, publisher: null, brand: null, attributes: {}, images: [],
  rating: 0, rating_count: 0, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-02T10:00:00Z', view_count: 7, orders_count: 1, open_orders: 0, wishlist_count: 3, removed_reason: null, archived_at: null, ...over,
});
const page = (items: object[], summary: object = {}) => ({ items, total: items.length, page: 1, page_size: 24, summary: { active: items.length, stock_value: '900.00', orders_in_progress: 0, needs_attention: 0, ...summary } });

const calls: string[] = [];
const server = setupServer(
  http.get('*/api/v1/listings/mine', () => HttpResponse.json(page([row({})]))),
  http.all('*/api/v1/*', async ({ request }) => {
    const body = request.method === 'GET' ? '' : await request.text();
    calls.push(`${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}${body ? ` ${body}` : ''}`);
    return request.method === 'DELETE' ? new HttpResponse(null, { status: 204 }) : HttpResponse.json({ results: [] });
  }),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => setReduceEffects(true));
afterEach(() => { server.resetHandlers(); calls.length = 0; toastStore.get().forEach((t) => dismissToast(t.id)); setReduceEffects(false); });
afterAll(() => server.close());

describe('My listings', () => {
  it('shows each item with its price, stock, status and counts', async () => {
    renderApp(<MyListingsPage />);
    const item = (await screen.findByRole('heading', { name: 'Anatomy atlas' })).closest('li')!;
    for (const text of ['৳450', 'Active', '7 views', '1 order', '3 saved', 'In stock: 2']) expect(within(item).getByText(text, { exact: false }), text).toBeTruthy();
  });

  it('says why an admin removed an item and offers no way to put it back', async () => {
    server.use(http.get('*/api/v1/listings/mine', () => HttpResponse.json(page([row({ status: 'removed', removed_reason: 'Copied textbook scan' })]))));
    renderApp(<MyListingsPage />);
    expect(await screen.findByText('Copied textbook scan', { exact: false })).toBeTruthy();
    for (const name of ['Edit', 'Resume', 'Pause']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('asks before deleting, then offers Undo', async () => {
    const user = userEvent.setup();
    renderApp(<MyListingsPage />);
    await user.click(await screen.findByRole('button', { name: 'More actions for Anatomy atlas' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(calls).toEqual([]); // nothing yet
    await user.click(within(screen.getByRole('dialog', { name: 'Delete this item?' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toContain('DELETE /listings/11111111-1111-1111-1111-111111111111'));
    await waitFor(() => expect(toastStore.get()[0]?.action?.label).toBe('Undo'));
    toastStore.get()[0].action!.run();
    await waitFor(() => expect(calls).toContain('POST /listings/11111111-1111-1111-1111-111111111111/restore'));
  });

  it('pauses the selected items in one request', async () => {
    const user = userEvent.setup();
    renderApp(<MyListingsPage />);
    await user.click(await screen.findByRole('checkbox', { name: 'Select Anatomy atlas' }));
    const bar = screen.getByRole('group', { name: '1 selected' });
    await user.click(within(bar).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(calls).toContain('POST /listings/bulk {"ids":["11111111-1111-1111-1111-111111111111"],"action":"pause"}'));
  });

  it('invites a new seller to post the first item', async () => {
    server.use(http.get('*/api/v1/listings/mine', () => HttpResponse.json(page([]))));
    renderApp(<MyListingsPage />);
    expect(await screen.findByText('You have not posted anything for sale')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Sell an item' }).length).toBeGreaterThan(0);
  });
});
