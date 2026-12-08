// @vitest-environment jsdom
/** Sales, top items and returning customers: the numbers shown, the period asked for, the empty states. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { ShopInsights } from './Insights';

const body = {
  days: 30, by: 'day', revenue: '1350.00', orders: 3, series: [{ date: '2026-12-07', orders: 3, revenue: '1350.00' }], by_status: { completed: 3, cancelled: 1 },
  top_items: [{ listing_id: 'l1', title: 'Anatomy atlas', units: 4, revenue: '1350.00' }], customers: { total: 2, repeat: 1, top: [{ first_name: 'Rafi', orders: 2 }] }, prep_minutes: 40, prep_orders: 2,
};
const nothing = { ...body, revenue: '0.00', orders: 0, series: [{ date: '2026-12-07', orders: 0, revenue: '0.00' }], by_status: {}, top_items: [], customers: { total: 0, repeat: 0, top: [] }, prep_minutes: null, prep_orders: 0 };
const asked: string[] = [];
const server = setupServer(
  http.get('*/api/v1/shop/insights', ({ request }) => { asked.push(new URL(request.url).search); return HttpResponse.json(body); }),
  http.get('*/api/v1/shop/insights.csv', ({ request }) => { asked.push(`csv${new URL(request.url).search}`); return new HttpResponse('a,b\n', { headers: { 'Content-Type': 'text/csv' } }); }),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => { server.resetHandlers(); asked.length = 0; });
afterAll(() => server.close());

describe('insights', () => {
  it('shows the sales, orders by status and how long preparing takes', async () => {
    renderApp(<ShopInsights view="sales" />);
    expect((await screen.findAllByText('৳1,350')).length).toBeGreaterThan(0);
    expect(screen.getByText('40 min')).toBeTruthy();
    expect(screen.getByText('Cancelled')).toBeTruthy();
  });

  it('asks for the period and grouping chosen, and exports the same', async () => {
    const user = userEvent.setup();
    renderApp(<ShopInsights view="sales" />);
    await screen.findByText('40 min');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Period' }), '90');
    await user.click(screen.getByRole('button', { name: 'By week' }));
    await waitFor(() => expect(asked.at(-1)).toBe('?days=90&by=week'));
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(asked.at(-1)).toBe('csv?report=sales&days=90&by=week'));
  });

  it('lists what sold most', async () => {
    renderApp(<ShopInsights view="items" />);
    expect(await screen.findByText('Anatomy atlas')).toBeTruthy();
  });

  it('lists who came back by first name and count', async () => {
    renderApp(<ShopInsights view="customers" />);
    expect(await screen.findByText('Rafi')).toBeTruthy();
    expect(screen.getByText('1 of 2 customers came back')).toBeTruthy();
  });

  it.each([['sales', 'No completed sales in this period'], ['items', 'Nothing sold in this period'], ['customers', 'No returning customers yet']] as const)('says so when there is nothing (%s)', async (view, text) => {
    server.use(http.get('*/api/v1/shop/insights', () => HttpResponse.json(nothing)));
    renderApp(<ShopInsights view={view} />);
    expect(await screen.findByText(text)).toBeTruthy();
  });
});
