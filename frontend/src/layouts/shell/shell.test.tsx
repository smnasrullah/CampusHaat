// @vitest-environment jsdom
/** The header search with suggestions, and the category mega-menu: keyboard, failures and empty lists. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { MegaMenu } from './MegaMenu';
import { SearchBar } from './SearchBar';

const CATS = [
  { id: 'c1', parent_id: null, kind: 'book', name_en: 'Books', name_bn: 'বই', slug: 'books' },
  { id: 'c2', parent_id: 'c1', kind: 'book', name_en: 'Engineering books', name_bn: 'প্রকৌশল বই', slug: 'eng' },
  { id: 'c3', parent_id: 'c1', kind: 'book', name_en: 'Medical books', name_bn: 'চিকিৎসা বই', slug: 'med' },
  { id: 'c4', parent_id: null, kind: 'instrument', name_en: 'Instruments', name_bn: 'যন্ত্রপাতি', slug: 'inst' },
  { id: 'c5', parent_id: 'c4', kind: 'instrument', name_en: 'Calculators', name_bn: 'ক্যালকুলেটর', slug: 'calc' },
];
const listing = (id: string, title: string, course_code: string | null) => ({
  id, kind: 'book', category_id: 'c2', title, description: '', condition: 'good', price: '300', quantity: 1, status: 'active', institution_id: null, department: null,
  course_code, author: null, isbn: null, edition: null, publisher: null, brand: null, images: [], rating: 0, rating_count: 0, created_at: '2026-12-01T00:00:00Z',
});
const server = setupServer(
  http.get('*/api/v1/categories', () => HttpResponse.json(CATS)),
  http.get('*/api/v1/listings', ({ request }) => {
    const q = new URL(request.url).searchParams.get('q') ?? '';
    return HttpResponse.json({ items: q === 'ab' ? [listing('l1', 'Abstract algebra notes', 'AB-2101')] : [], total: 1, page: 1, page_size: 5 });
  }),
  http.get('*/api/v1/institutions', () => HttpResponse.json([{ id: 'u1', name_en: 'Abc University', name_bn: null, short_name: null, kind: 'public_university', city: null, area_id: null, slug: 'abc' }])),
);

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}
const withRoutes = (ui: React.ReactNode) => <><Routes><Route path="*" element={ui} /></Routes><Where /></>;
const where = () => screen.getByTestId('where').textContent;

describe('SearchBar', () => {
  it('suggests listings, course codes, categories and universities after a pause', async () => {
    const user = userEvent.setup();
    renderApp(withRoutes(<SearchBar variant="header" />));
    await user.type(screen.getByRole('combobox', { name: /search/i }), 'ab');
    expect(await screen.findByRole('option', { name: /Abstract algebra notes/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /AB-2101/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Abc University/ })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /search/i }).getAttribute('aria-expanded')).toBe('true');
  });

  it('opens a suggestion with the arrow keys and Enter', async () => {
    const user = userEvent.setup();
    renderApp(withRoutes(<SearchBar variant="header" />));
    const box = screen.getByRole('combobox', { name: /search/i });
    await user.type(box, 'ab');
    await screen.findByRole('option', { name: /Abstract algebra notes/ });
    await user.keyboard('{ArrowDown}{Enter}');
    expect(where()).toBe('/listing/l1');
  });

  it('still searches with Enter when the server cannot be reached, and says so', async () => {
    server.use(http.get('*/api/v1/listings', () => new HttpResponse(null, { status: 503 })), http.get('*/api/v1/institutions', () => new HttpResponse(null, { status: 503 })));
    const user = userEvent.setup();
    renderApp(withRoutes(<SearchBar variant="header" />));
    await user.type(screen.getByRole('combobox', { name: /search/i }), 'ab');
    expect(await screen.findByText(/cannot reach the server/i)).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(where()).toBe('/browse?q=ab');
  });

  it('never blocks typing while suggestions load', async () => {
    server.use(http.get('*/api/v1/listings', async () => { await delay('infinite'); return HttpResponse.json({}); }));
    const user = userEvent.setup();
    renderApp(withRoutes(<SearchBar variant="header" />));
    const box = screen.getByRole('combobox', { name: /search/i }) as HTMLInputElement;
    await user.type(box, 'abcdef');
    expect(box.value).toBe('abcdef');
  });

  it('carries the category scope into Browse', async () => {
    const user = userEvent.setup();
    renderApp(withRoutes(<SearchBar variant="header" />));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Books' })).toBeTruthy()); // the scope select
    await user.selectOptions(screen.getByRole('combobox', { name: /category/i }), 'c1');
    await user.type(screen.getByRole('combobox', { name: /search/i }), 'x{Enter}');
    expect(where()).toBe('/browse?q=x&category_id=c1');
  });
});

describe('MegaMenu', () => {
  it('lists parents with their children and moves right into them', async () => {
    const user = userEvent.setup();
    renderApp(withRoutes(<MegaMenu />));
    await user.click(screen.getByRole('button', { name: /all categories/i }));
    const books = await screen.findByRole('menuitem', { name: 'Books' });
    books.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement?.textContent).toBe('Engineering books');
    await user.keyboard('{Enter}');
    expect(where()).toBe('/browse?category_id=c2');
  });

  it('shows an empty state when there are no categories', async () => {
    server.use(http.get('*/api/v1/categories', () => HttpResponse.json([])));
    const user = userEvent.setup();
    renderApp(withRoutes(<MegaMenu />));
    await user.click(screen.getByRole('button', { name: /all categories/i }));
    expect(await screen.findByText(/no categories yet/i)).toBeTruthy();
  });

  it('offers Retry when categories fail to load', async () => {
    server.use(http.get('*/api/v1/categories', () => new HttpResponse(null, { status: 500 })));
    const user = userEvent.setup();
    renderApp(withRoutes(<MegaMenu />));
    await user.click(screen.getByRole('button', { name: /all categories/i }));
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
