// @vitest-environment jsdom
/** One account per type: the Join chooser, each type's sign-up fields and sign-in page, the type badge. */
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AccountTypeBadge } from '@/layouts/shell/account';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { JoinPage } from './AccountTypePages';
import { LoginPage, RegisterPage } from './AuthPages';

const toasts: string[] = [];
vi.mock('@/lib/session', () => ({ completeLogin: vi.fn(async () => ({ account_type: 'delivery', status: 'active', approval_status: 'approved' })) }));
vi.mock('@/lib/toast', () => ({ toast: { success: (s: string) => toasts.push(s), error: (s: string) => toasts.push(s), ask: () => 0 } }));

const DISTRICTS = [
  { id: 'dhaka', name_en: 'Dhaka', name_bn: 'ঢাকা', level: 2, parent_id: null },
  { id: 'sylhet', name_en: 'Sylhet', name_bn: 'সিলেট', level: 2, parent_id: null },
];
const server = setupServer(
  http.get('*/api/v1/auth/config', () => HttpResponse.json({ captcha: 'disabled', turnstile_site_key: null, email_otp_minutes: 10, registration_hours: 48 })),
  http.get('*/api/v1/auth/methods', () => HttpResponse.json({ methods: [{ key: 'totp', enabled: true }, { key: 'email_otp', enabled: false }] })),
  http.get('*/api/v1/areas', () => HttpResponse.json(DISTRICTS)),
);
const bodies: Record<string, unknown> = {};
server.events.on('request:start', async ({ request }) => {
  if (request.method === 'POST') bodies[new URL(request.url).pathname.replace('/api/v1', '')] = await request.clone().json().catch(() => null);
});

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); for (const k of Object.keys(bodies)) delete bodies[k]; toasts.length = 0; useAuth.setState({ me: null }); });
afterAll(() => server.close());

async function fillCommon(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Full name'), 'Karim Mia');
  await user.type(screen.getByLabelText('Email'), 'karim@gmail.com');
  await user.type(screen.getByLabelText('Mobile number', { exact: false }), '01711111111');
  await user.type(screen.getByLabelText('Password', { exact: false }), 'Aa1aaaaaaaaa');
}

describe('JoinPage', () => {
  it('links every type to its own pages', () => {
    renderApp(<JoinPage />);
    const signUps = ['Sign up as a student or teacher', 'Sign up as a delivery man', 'Sign up as a shop'];
    expect(signUps.map((name) => screen.getByRole('link', { name }).getAttribute('href'))).toEqual(['/register', '/delivery/register', '/shop/register']);
    expect(screen.getAllByRole('link', { name: 'I already have one: sign in' }).map((a) => a.getAttribute('href'))).toEqual(['/login', '/delivery/login', '/shop/login']);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Student or teacher', 'Delivery man', 'Shop']);
  });

  it('keeps the way back to the page a guest came from', () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/join?next=%2Flisting%2Fabc']}><JoinPage /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole('link', { name: 'Sign up as a student or teacher' }).getAttribute('href')).toBe('/register?next=%2Flisting%2Fabc');
    expect(screen.getAllByRole('link', { name: 'I already have one: sign in' })[1].getAttribute('href')).toBe('/delivery/login?next=%2Flisting%2Fabc');
  });
});

describe('RegisterPage per type', () => {
  it('a delivery man gives vehicle, districts and address, never a university', async () => {
    server.use(http.post('*/api/v1/auth/register', () => HttpResponse.json({ registration_token: 'reg-token-123', expires_at: '2026-12-07T00:00:00Z', methods: ['totp'] }, { status: 202 })));
    const user = userEvent.setup();
    renderApp(<RegisterPage type="delivery" />);
    expect(screen.queryByRole('combobox', { name: /University/ })).toBeNull();
    await fillCommon(user);
    await user.selectOptions(screen.getByLabelText('Home district'), 'dhaka');
    await user.click(screen.getByRole('button', { name: 'Sylhet' }));
    await user.type(screen.getByLabelText('Full address', { exact: false }), 'House 1, Road 2, Mirpur');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(bodies['/auth/register']).toBeTruthy());
    const body = bodies['/auth/register'] as Record<string, unknown>;
    expect(body.account_type).toBe('delivery');
    expect(body.delivery).toEqual({ vehicle: 'motorbike', base_area_id: 'dhaka', address: 'House 1, Road 2, Mirpur', service_area_ids: ['dhaka', 'sylhet'] });
    expect(['profession', 'institution_id', 'department', 'batch_year', 'shop'].filter((k) => k in body)).toEqual([]);
  });

  it('a shop sees the server refusal under its own field', async () => {
    server.use(http.post('*/api/v1/auth/register', () => HttpResponse.json(
      { detail: { code: 'validation_error', fields: [{ field: 'shop.name', code: 'too_long', message: '' }] } }, { status: 422 },
    )));
    const user = userEvent.setup();
    renderApp(<RegisterPage type="shop" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Open your shop');
    await fillCommon(user);
    await user.type(screen.getByLabelText('Shop name'), 'Nilkhet Book Corner');
    await user.type(screen.getByLabelText('Shop address'), 'Shop 12, Nilkhet Market');
    await user.selectOptions(screen.getByLabelText('District'), 'dhaka');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByLabelText('Shop name').getAttribute('aria-invalid')).toBe('true'));
    const body = bodies['/auth/register'] as Record<string, unknown>;
    expect(body.account_type).toBe('shop');
    expect(body.shop).toEqual({ name: 'Nilkhet Book Corner', address: 'Shop 12, Nilkhet Market', area_id: 'dhaka', trade_license: null });
  });
});

describe('LoginPage per type', () => {
  it('signs in to the delivery account and points to the other types', async () => {
    server.use(http.post('*/api/v1/auth/login', () => HttpResponse.json({ next: 'verify', mfa_token: 'mfa', methods: [{ key: 'totp', last_used_at: null }], default_method: 'totp' })));
    const user = userEvent.setup();
    renderApp(<LoginPage type="delivery" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Delivery man sign-in');
    expect(screen.getByRole('link', { name: 'Student or teacher? Log in here' }).getAttribute('href')).toBe('/login');
    expect(screen.getByRole('link', { name: 'Running a shop? Log in here' }).getAttribute('href')).toBe('/shop/login');
    expect(screen.getByRole('link', { name: 'Sign up' }).getAttribute('href')).toBe('/delivery/register');
    await user.type(screen.getByLabelText('Email or mobile number'), 'karim@gmail.com');
    await user.type(screen.getByLabelText('Password'), 'Aa1aaaaaaaaa');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(bodies['/auth/login']).toEqual({ identifier: 'karim@gmail.com', password: 'Aa1aaaaaaaaa', account_type: 'delivery' }));
  });

  it('says which account this browser was signed out of', async () => {
    server.use(
      http.post('*/api/v1/auth/login', () => HttpResponse.json({ next: 'verify', mfa_token: 'mfa', methods: [{ key: 'totp', last_used_at: null }], default_method: 'totp' })),
      http.post('*/api/v1/auth/login/verify', () => HttpResponse.json({ access_token: 'acc', token_type: 'bearer', must_change_password: false, replaced_account_type: 'user' })),
    );
    const user = userEvent.setup();
    renderApp(<LoginPage type="delivery" />);
    await user.type(screen.getByLabelText('Email or mobile number'), 'karim@gmail.com');
    await user.type(screen.getByLabelText('Password'), 'Aa1aaaaaaaaa');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('123456');
    await waitFor(() => expect(toasts).toEqual(['You were signed out of your Student / Teacher account in this browser.']));
  });

  it('admin sign-in offers no sign-up and no other types', () => {
    renderApp(<LoginPage type="admin" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Admin sign-in');
    expect(screen.queryByRole('link', { name: 'Sign up' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Log in here/ })).toBeNull();
  });
});

describe('AccountTypeBadge', () => {
  it('names the signed-in account type', () => {
    useAuth.setState({ me: { account_type: 'shop' } as Me });
    renderApp(<AccountTypeBadge />);
    expect(screen.getByText('Shop').closest('[data-skin]')?.getAttribute('data-skin')).toBe('shop');
  });
});
