// @vitest-environment jsdom
/** The shop's own profile and approval status, and the page anyone can open. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StorePage } from '@/pages/public/StorePage';
import { useAuth, type Me } from '@/store/auth';
import { renderApp, setupDom } from '@/test/setup';
import { ShopHelp } from './Help';
import { ShopProfile, ShopStatus } from './Profile';

const profile = {
  name: 'Nilkhet Books', slug: 'nilkhet-books', description: 'Medical books', address: 'Shop 12, Nilkhet', area_id: 'd1', has_trade_license: false,
  approval_status: 'approved', approval_reason: null, opening_hours: null, accept_within_minutes: 60, rating: 4.5, rating_count: 2,
};
const sent: unknown[] = [];
const server = setupServer(
  http.get('*/api/v1/shop/profile', () => HttpResponse.json(profile)),
  http.patch('*/api/v1/shop/profile', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(profile); }),
  http.get('*/api/v1/areas', () => HttpResponse.json([{ id: 'd1', name_en: 'Dhaka', name_bn: 'ঢাকা', level: 2, parent_id: 'x' }])),
  http.get('*/api/v1/public/shops/:key', () => HttpResponse.json({
    slug: 'nilkhet-books', name: 'Nilkhet Books', district: { name_en: 'Dhaka', name_bn: 'ঢাকা' }, description: 'Medical books', opening_hours: { days: [5, 6], open: '10:00', close: '20:00' },
    rating: 4.5, rating_count: 2, items: [], total: 0, page: 1, page_size: 24,
  })),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => useAuth.setState({ me: { id: 's', account_type: 'shop', status: 'active', approval_status: 'approved' } as Me }));
afterEach(() => { server.resetHandlers(); sent.length = 0; useAuth.setState({ me: null }); });
afterAll(() => server.close());

describe('shop profile', () => {
  it('shows what the admin checked as fixed text and saves the rest', async () => {
    const user = userEvent.setup();
    renderApp(<ShopProfile />);
    expect(await screen.findByText('Shop 12, Nilkhet')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /address/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'View your public page' }).getAttribute('href')).toBe('/store/nilkhet-books');
    await user.click(screen.getByRole('checkbox', { name: 'Show opening hours' }));
    await user.click(screen.getByRole('checkbox', { name: /^Sat/ }));
    const minutes = screen.getByRole('spinbutton', { name: 'Accept new orders within (minutes)' });
    await user.clear(minutes);
    await user.type(minutes, '45');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toEqual([{ description: 'Medical books', opening_hours: { days: [5], open: '10:00', close: '20:00' }, accept_within_minutes: 45 }]));
  });

  it('asks for at least one day when hours are shown', async () => {
    const user = userEvent.setup();
    renderApp(<ShopProfile />);
    await user.click(await screen.findByRole('checkbox', { name: 'Show opening hours' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Choose at least one day.')).toBeTruthy();
    expect(sent).toEqual([]);
  });
});

describe('approval status', () => {
  it('shows the three steps done for an approved shop', async () => {
    renderApp(<ShopStatus />);
    expect(await screen.findByText('Your shop is approved and can sell.')).toBeTruthy();
    expect(screen.getAllByText('(Done)', { exact: false }).length).toBe(3);
  });

  it('gives the admin’s reason when a shop is stopped', async () => {
    server.use(http.get('*/api/v1/shop/profile', () => HttpResponse.json({ ...profile, approval_status: 'suspended', approval_reason: 'Scanned textbooks' })));
    renderApp(<ShopStatus />);
    expect(await screen.findByText('Scanned textbooks', { exact: false })).toBeTruthy();
  });
});

describe('the public shop page', () => {
  it('shows name, district, hours and rating, and says when nothing is on sale', async () => {
    renderApp(<StorePage slug="nilkhet-books" />);
    expect(await screen.findByRole('heading', { name: 'Nilkhet Books' })).toBeTruthy();
    expect(screen.getByText('Dhaka')).toBeTruthy();
    expect(screen.getByText(/10:00/)).toBeTruthy();
    expect(screen.getByText('Nothing on sale right now')).toBeTruthy();
  });

  it('says so when there is no such shop', async () => {
    server.use(http.get('*/api/v1/public/shops/:key', () => HttpResponse.json({ detail: { code: 'shop_not_found' } }, { status: 404 })));
    renderApp(<StorePage slug="gone" />);
    expect(await screen.findByText('This shop page is not available.')).toBeTruthy();
  });
});

describe('shop help', () => {
  it('answers the counter’s questions', () => {
    renderApp(<ShopHelp />);
    expect(screen.getByText('How does the pickup code work?')).toBeTruthy();
  });
});
