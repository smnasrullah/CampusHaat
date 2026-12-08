// @vitest-environment jsdom
/** The shell of every account type: badges from live counts, the "All features" drawer (filter, folding groups, keys),
 *  a collapsible sidebar that remembers, the Ctrl/⌘ K palette, breadcrumbs. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminLayout, DeliveryLayout, ShopLayout, SignedInLayout } from '@/layouts';
import { useAuth, type Me } from '@/store/auth';
import { setupDom } from '@/test/setup';

const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const server = setupServer(
  http.get('*/api/v1/public/config', () => HttpResponse.json({ feedback_form_url: 'https://forms.gle/x' })),
  http.get('*/api/v1/admin/stats', () => HttpResponse.json({ kyc_pending: 3, payments_to_verify: 0, reports_open: 1 })),
  http.get('*/api/v1/admin/dashboard', () => HttpResponse.json({ support_open: 2 })),
  http.all('*/api/v1/*', () => HttpResponse.json([])),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => { localStorage.clear(); useAuth.setState({ me: ADMIN, token: 't', ready: true }); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
function at(path: string, Layout: () => React.JSX.Element = AdminLayout) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route element={<Layout />}><Route path="*" element={<><p>page</p><Where /></>} /></Route></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const as = (account_type: Me['account_type']) => useAuth.setState({ me: { ...ADMIN, account_type }, token: 't', ready: true });
const sidebar = () => screen.getAllByRole('navigation', { name: 'Admin console' })[0];

describe('the footer', () => {
  it('has the theme menu on a phone, where the header has none, for every account type', async () => {
    for (const [type, Layout] of [['user', SignedInLayout], ['delivery', DeliveryLayout], ['shop', ShopLayout], ['admin', AdminLayout]] as const) {
      as(type);
      const view = at('/', Layout);
      const footer = screen.getByRole('contentinfo');
      const theme = within(footer).getByRole('button', { name: /^Theme:/ });
      // the header shows its own from `sm` up, so the footer's is for phones only
      expect(theme.closest('.sm\\:hidden'), type).not.toBeNull();
      view.unmount();
    }
  });
});

describe('the sidebar', () => {
  it('shows what is waiting on each item, from the live counts, and says it in words', async () => {
    at('/admin');
    const kyc = await within(sidebar()).findByRole('link', { name: /NID/ });
    await waitFor(() => expect(within(kyc).getByText('3 waiting')).toBeTruthy());
    expect(within(within(sidebar()).getByRole('link', { name: /Inbox/ })).getByText('2 waiting')).toBeTruthy();
    expect(within(within(sidebar()).getByRole('link', { name: /Payments to verify/ })).queryByText(/waiting/)).toBeNull(); // 0: no badge
  });

  it('groups the admin pages under headings', () => {
    at('/admin');
    for (const h of ['Review', 'People', 'Platform']) expect(within(sidebar()).getByText(h)).toBeTruthy();
  });

  it('collapses to icons, keeps the names for screen readers, and remembers the choice', async () => {
    const user = userEvent.setup();
    const first = at('/admin');
    const toggle = screen.getByRole('button', { name: 'Collapse menu' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Expand menu' }).getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('ch-sidebar')).toBe('collapsed');
    expect(within(sidebar()).getByRole('link', { name: /NID/ })).toBeTruthy(); // still has its name
    first.unmount();
    at('/admin');
    expect(screen.getByRole('button', { name: 'Expand menu' })).toBeTruthy();
  });
});

describe('breadcrumbs', () => {
  it('say where a page sits, and are silent on the console home', () => {
    const home = at('/admin');
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    home.unmount();
    at('/admin/audit');
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Admin console' }).getAttribute('href')).toBe('/admin');
    expect(within(crumbs).getByText('Audit log').getAttribute('aria-current')).toBe('page');
  });
});

describe('the command palette', () => {
  it('opens with Ctrl K, finds a page by typing and goes there with Enter', async () => {
    const user = userEvent.setup();
    at('/admin');
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Search and jump' }, { timeout: 8000 }); // the palette's code loads on first use
    await user.type(within(dialog).getByRole('combobox'), 'audit');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/audit'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search and jump' })).toBeNull());
  });

  it('opens from the search button too, and says when nothing matches', async () => {
    const user = userEvent.setup();
    at('/admin');
    await user.click(screen.getByRole('button', { name: /Search pages and actions/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search and jump' }, { timeout: 8000 }); // the palette's code loads on first use
    await user.type(within(dialog).getByRole('combobox'), 'zzzzzz');
    expect(await within(dialog).findByText('Nothing matches.')).toBeTruthy();
  });
});

describe('every account type draws from its config', () => {
  it.each([
    ['user', SignedInLayout, '/app', 'My account', ['Cart', 'My posts', 'Messages']],
    ['delivery', DeliveryLayout, '/delivery', 'Delivery console', ['Requests in my areas', 'Earnings', 'Messages']],
    ['shop', ShopLayout, '/shop', 'Shop console', ['Delivery orders', 'Listings', 'Messages']],
  ] as const)('%s', (type, Layout, path, title, labels) => {
    as(type);
    at(path, Layout);
    const nav = screen.getAllByRole('navigation', { name: title })[0];
    for (const l of labels) expect(within(nav).getByRole('link', { name: new RegExp(l) })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: /NID verification/ })).toBeNull(); // no admin page
    expect(screen.getByRole('navigation', { name: 'Main pages' })).toBeTruthy();
  });
});

describe('the "All features" drawer', () => {
  it('narrows to the pages that match, says when none does, and Escape clears', async () => {
    const user = userEvent.setup();
    at('/admin');
    const box = within(sidebar()).getByRole('searchbox', { name: 'Find a page' });
    await user.type(box, 'pay');
    const links = within(sidebar()).getAllByRole('link').map((a) => a.textContent);
    expect(links.some((l) => /Payments to verify/.test(l ?? ''))).toBe(true);
    expect(links.some((l) => /Payouts/.test(l ?? ''))).toBe(true);
    expect(links.some((l) => /Audit log/.test(l ?? ''))).toBe(false);
    await user.clear(box);
    await user.type(box, 'zzzz');
    expect(within(sidebar()).getByText('No page matches.')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect((box as HTMLInputElement).value).toBe('');
    expect(within(sidebar()).getByRole('link', { name: /Audit log/ })).toBeTruthy();
  });

  it('Enter in the filter opens the first match', async () => {
    const user = userEvent.setup();
    at('/admin');
    await user.type(within(sidebar()).getByRole('searchbox', { name: 'Find a page' }), 'audit{Enter}');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/audit'));
  });

  it('folds a group, shows what waits inside it, and remembers', async () => {
    const user = userEvent.setup();
    const first = at('/admin');
    const review = within(sidebar()).getByRole('button', { name: /Review/ });
    expect(review.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(within(sidebar()).getByRole('link', { name: /NID/ })).toBeTruthy());
    await user.click(review);
    expect(review.getAttribute('aria-expanded')).toBe('false');
    expect(within(sidebar()).queryByRole('link', { name: /NID/ })).toBeNull();
    await waitFor(() => expect(within(review).getByText('3 waiting')).toBeTruthy());
    first.unmount();
    at('/admin');
    expect(within(sidebar()).getByRole('button', { name: /Review/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('moves between entries with the arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    at('/admin');
    const entries = () => [...sidebar().querySelectorAll<HTMLElement>('a[href], button[aria-expanded]')];
    entries()[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(entries()[1]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(entries().at(-1));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(entries()[0]); // wraps
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(entries().at(-1));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(entries()[0]);
  });
});
