// @vitest-environment jsdom
/** Editing an item: the stock is sent only when the seller changed it, with the number their screen showed. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Listing } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { renderApp, setupDom } from '@/test/setup';
import { SellForm } from './SellForm';

const listing: Listing = {
  id: '11111111-1111-1111-1111-111111111111', seller_id: 'u1', shop_id: 's1', kind: 'book', category_id: null, title: 'Anatomy atlas', description: '', condition: 'good', price: '450.00', quantity: 2,
  status: 'active', institution_id: null, department: null, course_code: null, area_id: null, author: null, isbn: null, edition: null, publisher: null, brand: null, attributes: {}, images: [],
  rating: 0, rating_count: 0, created_at: '2026-12-01T10:00:00Z',
};
const sent: Record<string, unknown>[] = [];
const server = setupServer(
  http.patch('*/api/v1/listings/:id', async ({ request }) => { sent.push((await request.json()) as Record<string, unknown>); return HttpResponse.json(listing); }),
  http.get('*/api/v1/*', () => HttpResponse.json([])),
);
setupDom();
beforeAll(() => { server.listen({ onUnhandledFrame: 'bypass' }); useAuth.setState({ me: { id: 'u1', account_type: 'shop', profile: null } as never }); });
afterEach(() => { sent.length = 0; });
afterAll(() => server.close());

describe('editing an item', () => {
  it('leaves the stock alone when the seller did not change it', async () => {
    const user = userEvent.setup();
    renderApp(<SellForm listing={listing} />);
    await user.type(screen.getByLabelText('Title'), ' 2nd');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).not.toHaveProperty('quantity');
    expect(sent[0]).not.toHaveProperty('expected_quantity');
  });

  it('sends a new stock with the number the screen showed', async () => {
    const user = userEvent.setup();
    renderApp(<SellForm listing={listing} />);
    const stock = screen.getByRole('spinbutton', { name: /Quantity|Stock/ });
    await user.clear(stock);
    await user.type(stock, '9');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ quantity: 9, expected_quantity: 2 });
  });
});
