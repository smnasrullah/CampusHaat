// @vitest-environment jsdom
/** The public shell: guests are sent to log in and come back; members see their cart; the footer says what is true. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import { setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { Footer } from './Footer';
import { Header } from './Header';
import { TabBar } from './TabBar';

const listing = (id: string, seller: string, title: string) => ({
  id, seller_id: seller, shop_id: null, kind: 'book', category_id: null, title, description: '', condition: 'good', price: '250.00', quantity: 3, status: 'active',
  institution_id: null, department: null, course_code: null, area_id: null, author: null, isbn: null, edition: null, publisher: null, brand: null, attributes: {},
  images: [], rating: 0, rating_count: 0, created_at: '2026-12-01T00:00:00Z',
});
const server = setupServer(
  http.get('*/api/v1/categories', () => HttpResponse.json([])),
  http.get('*/api/v1/cart', () => HttpResponse.json([{ quantity: 1, listing: listing('a', 's1', 'Algebra notes') }, { quantity: 2, listing: listing('b', 's2', 'Lab coat') }])),
  http.get('*/api/v1/wishlist', () => HttpResponse.json([])),
  http.get('*/api/v1/conversations/unread', () => HttpResponse.json({ messages: 0 })),
  http.get('*/api/v1/notifications', () => HttpResponse.json([])),
);
const member = { id: 'u1', full_name: 'Rahim Uddin', status: 'active', account_type: 'user', approval_status: null, must_change_password: false, profile: null } as unknown as Me;

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => useAuth.setState({ me: null, token: null, ready: true }));
afterEach(() => { server.resetHandlers(); return setLanguage('en'); });
afterAll(() => server.close());

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}
function shell(ui: React.ReactNode, at = '/browse') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}><Routes><Route path="*" element={<>{ui}<Where /></>} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const where = () => screen.getByTestId('where').textContent;

describe('a guest', () => {
  it('is sent to log in from the cart and comes back to this page', async () => {
    const user = userEvent.setup();
    shell(<Header />);
    await user.click(screen.getAllByRole('link', { name: 'Cart' })[0]);
    expect(where()).toBe('/login?next=%2Fbrowse');
  });

  it('is sent to log in from saved items', async () => {
    const user = userEvent.setup();
    shell(<Header />);
    await user.click(screen.getAllByRole('link', { name: 'Saved items' })[0]);
    expect(where()).toBe('/login?next=%2Fbrowse');
  });

  it('is sent to log in from the tab bar’s Sell and Messages', async () => {
    const user = userEvent.setup();
    shell(<TabBar />);
    await user.click(screen.getByRole('link', { name: 'Sell' }));
    expect(where()).toBe('/login?next=%2Fbrowse');
    await user.click(screen.getByRole('link', { name: /home/i }));
    await user.click(screen.getByRole('link', { name: 'Messages' }));
    expect(where()).toBe('/login'); // home needs no way back: logging in lands there anyway
  });
});

describe('a member', () => {
  it('sees the number of cart lines and opens the mini-cart with them', async () => {
    useAuth.setState({ me: member, token: 't' });
    const user = userEvent.setup();
    shell(<Header />);
    const cart = await screen.findByRole('button', { name: 'Cart (2)' });
    await user.click(cart);
    const panel = screen.getByRole('dialog', { name: 'Your cart' });
    expect(within(panel).getByText('Algebra notes')).toBeTruthy();
    expect(within(panel).getByText('Lab coat')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'Go to checkout' }).getAttribute('href')).toBe('/app/cart');
  });

  it('removes a line with an Undo inside the mini-cart (a toast would sit under the dialog)', async () => {
    const sent: string[] = [];
    server.use(
      http.delete('*/api/v1/cart/:id', ({ params }) => { sent.push(`DELETE ${params.id}`); return new HttpResponse(null, { status: 204 }); }),
      http.put('*/api/v1/cart/:id', async ({ params, request }) => { sent.push(`PUT ${params.id} ${JSON.stringify(await request.json())}`); return new HttpResponse(null, { status: 204 }); }),
    );
    useAuth.setState({ me: member, token: 't' });
    const user = userEvent.setup();
    shell(<Header />);
    await user.click(await screen.findByRole('button', { name: 'Cart (2)' }));
    const panel = screen.getByRole('dialog', { name: 'Your cart' });
    await user.click(within(panel).getByRole('button', { name: /remove: algebra notes/i }));
    expect(within(panel).getByRole('status').textContent).toMatch(/Removed: Algebra notes/);
    await user.click(within(panel).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sent).toEqual(['DELETE a', 'PUT a {"quantity":1}']));
  });

  it('reads the cart count in Bangla digits in Bangla', async () => {
    await setLanguage('bn');
    useAuth.setState({ me: member, token: 't' });
    shell(<Header />);
    expect(await screen.findByRole('button', { name: /\(২\)/ })).toBeTruthy();
  });
});

describe('on a phone (jsdom matches no min-width query)', () => {
  it('renders one search and no desktop navigation row, so a phone does no desktop work', () => {
    shell(<Header />);
    expect(screen.getAllByRole('search')).toHaveLength(1);
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    expect(screen.queryByRole('button', { name: /all categories/i })).toBeNull();
  });
});

describe('Footer', () => {
  it('states the three trust facts', () => {
    shell(<Footer />);
    for (const text of ['Checked couriers and shops', 'You choose the courier', 'Built for campuses']) expect(screen.getByText(text)).toBeTruthy();
  });
});
