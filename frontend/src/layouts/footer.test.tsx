// @vitest-environment jsdom
/** Every layout ends with the one footer (feedback link, Report to admin, the credit), and the console footers sit above the phone's bottom bar. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupDom } from '@/test/setup';
import { useAuth, type AccountType, type Me } from '@/store/auth';
import { AdminLayout, AuthLayout, DeliveryLayout, PublicLayout, ShopLayout } from '@/layouts';

const me = (account_type: AccountType): Me => ({
  id: 'u1', email: 'a@example.com', phone: '01700000000', full_name: 'Mina', username: null, status: 'active', account_type, approval_status: 'approved',
  must_change_password: false, kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0,
});
const server = setupServer(
  http.get('*/api/v1/public/config', () => HttpResponse.json({ feedback_form_url: 'https://forms.gle/x' })),
  http.all('*/api/v1/*', () => HttpResponse.json([])), // everything else a layout asks for (cart, notifications, categories ...): nothing
);

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => useAuth.setState({ me: null, token: null, ready: true }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function at(path: string, layout: React.ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route element={layout}><Route path="*" element={<p>page</p>} /></Route></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe.each<[string, string, React.ReactElement, AccountType | null, boolean]>([
  ['the public pages', '/', <PublicLayout />, null, false],
  ['sign-in', '/login', <AuthLayout />, null, false],
  ['the delivery console', '/delivery', <DeliveryLayout />, 'delivery', true],
  ['the shop console', '/shop', <ShopLayout />, 'shop', true],
  ['the admin console', '/admin', <AdminLayout />, 'admin', true],
])('%s', (_name, path, layout, type, hasBar) => {
  it('ends with exactly one footer carrying the credit and the feedback link', async () => {
    if (type) useAuth.setState({ me: me(type), token: 't' });
    at(path, layout);
    const footers = await screen.findAllByRole('contentinfo');
    expect(footers).toHaveLength(1);
    expect(footers[0].textContent).toContain('S. M. Nasrullah Hamim, Mst Tamanna Akter Hira');
    expect(await within(footers[0]).findByRole('link', { name: /Google Form/ })).toBeTruthy(); // a menu may link it too
    expect(footers[0].textContent).not.toContain('forms.gle');
    // the report button is for everyone but admins
    expect(screen.queryAllByRole('button', { name: 'Report to admin' }).length > 0).toBe(type !== 'admin');
    // consoles have a fixed bottom bar on phones: the footer keeps clear of it
    expect(footers[0].classList.contains('pb-tabbar')).toBe(hasBar);
    // the admin console's floating "Shortcuts" button sits at the bottom right: the credit keeps clear of it
    expect(footers[0].classList.contains('lg:pr-40')).toBe(type === 'admin');
  });
});

describe('the public footer is one landmark', () => {
  it('holds the theme and language buttons too, so a screen-reader user finds them in the footer (Phase 19-5)', async () => {
    at('/', <PublicLayout />);
    const [footer] = await screen.findAllByRole('contentinfo');
    expect(within(footer).getByRole('button', { name: /^Theme:/ })).toBeTruthy();
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });
});

describe('the floating join card for visitors', () => {
  it('has room under the footer while it is on screen, and gives it back when it is closed (it must not cover Report to admin)', async () => {
    const user = userEvent.setup();
    at('/', <PublicLayout />);
    const credit = await screen.findByText(/Made by S\. M\. Nasrullah Hamim/);
    const wrapper = () => credit.closest('footer')!;
    expect(wrapper().className).toContain('pb-44');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(wrapper().className).toContain('pb-20');
    expect(wrapper().className).not.toContain('pb-44');
  });
});
