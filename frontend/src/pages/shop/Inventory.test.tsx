// @vitest-environment jsdom
/** Stock levels, one item's history, categories, and the shop's own listings: what each shows and sends. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dismissToast, toastStore } from '@/lib/toast';
import { renderApp, setupDom } from '@/test/setup';
import { ShopCategories } from './Categories';
import { StockHistory, StockLevels } from './Inventory';
import { ShopListings } from './Listings';

const level = (id: string, title: string, over: object = {}) => ({ id, title, status: 'active', price: '450.00', quantity: 8, low_stock_at: null, level: 3, low: false, ...over });
const listing = {
  id: 'l1', seller_id: 's', shop_id: 's1', kind: 'book', category_id: 'c1', title: 'Anatomy atlas', description: '', condition: 'good', price: '450.00', quantity: 8, status: 'active',
  institution_id: null, department: null, course_code: null, area_id: null, author: null, isbn: null, edition: null, publisher: null, brand: null, attributes: {}, images: [],
  rating: 0, rating_count: 0, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-02T10:00:00Z', view_count: 7, orders_count: 1, open_orders: 0, wishlist_count: 0, removed_reason: null, archived_at: null, low_stock_at: null,
};
const sent: string[] = [];
const asked: string[] = [];
const server = setupServer(
  http.get('*/api/v1/shop/stock', ({ request }) => {
    asked.push(new URL(request.url).search);
    return HttpResponse.json({ items: [level('l1', 'Anatomy atlas'), level('l2', 'Stethoscope', { quantity: 1, low: true })], total: 2, page: 1, page_size: 50, default_level: 3 });
  }),
  http.get('*/api/v1/shop/stock/l1/history', () => HttpResponse.json({ title: 'Anatomy atlas', quantity: 8, items: [
    { change: -2, quantity_after: 8, reason: 'order', by: 'buyer', order_id: 'o1', order_no: 'CH-100', at: '2026-12-03T10:00:00Z' },
    { change: 10, quantity_after: 10, reason: 'import', by: 'you', order_id: null, order_no: null, at: '2026-12-01T10:00:00Z' },
  ] })),
  http.get('*/api/v1/shop/categories', () => HttpResponse.json([{ category_id: 'c1', name_en: 'Medical books', name_bn: 'মেডিকেল বই', total: 4, on_sale: 3 }, { category_id: null, name_en: null, name_bn: null, total: 1, on_sale: 0 }])),
  http.get('*/api/v1/categories', () => HttpResponse.json([{ id: 'c1', name_en: 'Medical books', name_bn: 'মেডিকেল বই', slug: 'medical', parent_id: null, kind: 'book' }])),
  http.get('*/api/v1/listings/mine', ({ request }) => {
    asked.push(new URL(request.url).search);
    return HttpResponse.json({ items: [listing], total: 1, page: 1, page_size: 24, summary: { active: 1, stock_value: '3600.00', orders_in_progress: 0, needs_attention: 0 } });
  }),
  http.patch('*/api/v1/listings/:id', async ({ params, request }) => { sent.push(`${params.id} ${await request.text()}`); return HttpResponse.json(listing); }),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => { server.resetHandlers(); sent.length = 0; asked.length = 0; toastStore.get().forEach((t) => dismissToast(t.id)); localStorage.clear(); });
afterAll(() => server.close());

describe('stock levels', () => {
  it('marks what is running low in words', async () => {
    renderApp(<StockLevels />);
    const row = (await screen.findByText('Stethoscope')).closest('li, tr') as HTMLElement;
    expect(within(row).getByText('Low')).toBeTruthy();
    expect(within((screen.getByText('Anatomy atlas')).closest('li, tr') as HTMLElement).queryByText('Low')).toBeNull();
  });

  it('saves a new stock number against the one on screen, and offers the way back', async () => {
    const user = userEvent.setup();
    renderApp(<StockLevels />);
    const box = await screen.findByRole('spinbutton', { name: 'Stock of Anatomy atlas' });
    await user.clear(box);
    await user.type(box, '12{Enter}');
    await waitFor(() => expect(sent).toEqual(['l1 {"quantity":12,"expected_quantity":8}']));
    await waitFor(() => expect(toastStore.get()[0]?.action?.label).toBe('Undo'));
    toastStore.get()[0].action!.run();
    await waitFor(() => expect(sent[1]).toBe('l1 {"quantity":8,"expected_quantity":12}'));
  });

  it('says so when something was sold meanwhile', async () => {
    server.use(http.patch('*/api/v1/listings/:id', () => HttpResponse.json({ detail: { code: 'stock_changed' } }, { status: 409 })));
    const user = userEvent.setup();
    renderApp(<StockLevels />);
    const box = await screen.findByRole('spinbutton', { name: 'Stock of Anatomy atlas' });
    await user.clear(box);
    await user.type(box, '12{Enter}');
    await waitFor(() => expect(toastStore.get()[0]?.tone).toBe('danger'));
  });

  it('sets the level an item warns at', async () => {
    const user = userEvent.setup();
    renderApp(<StockLevels />);
    await user.type(await screen.findByRole('spinbutton', { name: 'Warn level of Anatomy atlas' }), '5{Enter}');
    await waitFor(() => expect(sent).toEqual(['l1 {"low_stock_at":5}']));
  });

  it('asks the server for the low ones only on the alerts page', async () => {
    renderApp(<StockLevels low />);
    await screen.findByText('Stethoscope');
    expect(asked[0]).toContain('low=true');
  });
});

describe('stock history', () => {
  it('says what changed, why and by whom', async () => {
    renderApp(<StockHistory id="l1" />);
    const sale = (await screen.findByText('CH-100')).closest('li, tr') as HTMLElement;
    for (const text of ['Sold in an order', 'Buyer', '-2']) expect(within(sale).getByText(text, { exact: false }), text).toBeTruthy();
    expect(screen.getByText('Imported from a file')).toBeTruthy();
  });
});

describe('categories', () => {
  it('counts the items in each and links to them', async () => {
    renderApp(<ShopCategories />);
    const link = await screen.findByRole('link', { name: /Medical books/ });
    expect(link.getAttribute('href')).toBe('/shop/listings?category=c1');
    expect(screen.getByText('No category')).toBeTruthy();
  });
});

describe('shop listings', () => {
  it('edits stock in place and links to the history and the import page', async () => {
    const user = userEvent.setup();
    renderApp(<ShopListings />);
    const box = await screen.findByRole('spinbutton', { name: 'Stock of Anatomy atlas' });
    await user.clear(box);
    await user.type(box, '9{Enter}');
    await waitFor(() => expect(sent).toEqual(['l1 {"quantity":9,"expected_quantity":8}']));
    expect(screen.getByRole('link', { name: 'Import or export' }).getAttribute('href')).toBe('/shop/import');
    await user.click(screen.getByRole('button', { name: 'More actions for Anatomy atlas' }));
    expect((await screen.findByRole('link', { name: 'Stock history' })).getAttribute('href')).toBe('/shop/inventory/l1');
    expect(screen.getByRole('button', { name: 'Views', hidden: true })).toBeTruthy();
  });
});
