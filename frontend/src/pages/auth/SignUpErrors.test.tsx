// @vitest-environment jsdom
/** A sign-up that fails says why, next to what has to change, where the person is looking. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { RegisterPage } from './AuthPages';

vi.mock('@/lib/session', () => ({ completeLogin: vi.fn(async () => ({ account_type: 'user', status: 'active', approval_status: null })) }));

const server = setupServer(
  http.get('*/api/v1/auth/config', () => HttpResponse.json({ captcha: 'disabled', turnstile_site_key: null, email_otp_minutes: 10, registration_hours: 48 })),
  http.get('*/api/v1/auth/methods', () => HttpResponse.json({ methods: [{ key: 'totp', enabled: true }, { key: 'email_otp', enabled: false }] })),
  http.get('*/api/v1/institutions', () => HttpResponse.json([
    { id: 'du', name_en: 'University of Dhaka', name_bn: null, short_name: null, kind: 'public_university', city: 'Dhaka', area_id: null, slug: 'du', district: { name_en: 'Dhaka', name_bn: null } },
  ])),
  http.get('*/api/v1/institutions/du', () => HttpResponse.json({ id: 'du', name_en: 'University of Dhaka', name_bn: null, short_name: null, kind: 'public_university', city: 'Dhaka', area_id: null, slug: 'du', district: null })),
);

let sent: Record<string, unknown>[] = [];
server.events.on('request:start', async ({ request }) => {
  if (request.method === 'POST' && request.url.endsWith('/auth/register')) sent.push(await request.clone().json());
});

setupDom();
const scrolled: Element[] = [];
beforeAll(() => {
  Element.prototype.scrollIntoView = function () { scrolled.push(this); };
  server.listen({ onUnhandledFrame: 'error' });
});
afterEach(() => { server.resetHandlers(); sent = []; scrolled.length = 0; });
afterAll(() => server.close());

const registered = () => HttpResponse.json({ registration_token: 'reg-token', expires_at: '2026-12-07T00:00:00Z', methods: ['totp'] }, { status: 202 });
const refuse = (status: number, detail: object, headers?: Record<string, string>) => HttpResponse.json({ detail }, { status, headers });
type User = ReturnType<typeof userEvent.setup>;
const box = (label: string | RegExp) => screen.getByLabelText(label, { exact: typeof label !== 'string' }) as HTMLInputElement;
const name = () => box('Full name');
const email = () => box('Email');
const phone = () => box('Mobile number');
const password = () => box(/^Password$/);
const university = () => screen.getByRole('combobox', { name: /University/ }) as HTMLInputElement;
const submit = (user: User) => user.click(screen.getByRole('button', { name: 'Create account' }));
/** The message tied to a control (aria-describedby). */
const note = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

async function fill(user: User, values: { phone?: string; password?: string } = {}) {
  await user.type(name(), 'Test Person');
  await user.type(email(), 'person@gmail.com');
  await user.type(phone(), values.phone ?? '01911111111');
  await user.type(password(), values.password ?? 'Aa1aaaaaaaaa');
  await user.click(university());
  await user.click(await screen.findByRole('option', { name: /University of Dhaka/ }));
  await user.click(screen.getByRole('checkbox'));
}

describe('before anything is sent', () => {
  it('marks every missing field and takes the person to the first one', async () => {
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await submit(user);
    await waitFor(() => expect(name().getAttribute('aria-invalid')).toBe('true'));
    for (const el of [email(), phone(), password(), university(), screen.getByRole('checkbox') as HTMLElement]) expect(el.getAttribute('aria-invalid')).toBe('true');
    expect(note(university())).toContain('Choose your university');
    expect(document.activeElement).toBe(name());
    expect(scrolled).toContain(name());
    expect(sent).toEqual([]);
  });

  it('checks the email address and the Bangladeshi number on the spot', async () => {
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await user.type(email(), 'person@nowhere');
    await user.type(phone(), '01211111111');
    await user.tab();
    await waitFor(() => expect(note(phone())).toContain('01'));
    expect(phone().getAttribute('aria-invalid')).toBe('true');
    expect(note(email())).toContain('valid email');
  });

  it('accepts a number written with +880 or in Bangla digits', async () => {
    server.use(http.post('*/api/v1/auth/register', registered));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user, { phone: '+880 ১৯১১-১১১১১১' });
    await submit(user);
    expect(await screen.findByText('Step 2 of 3')).toBeTruthy();
  });

  it('shows which password rules are still missing', async () => {
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await user.type(password(), 'abc');
    const rule = (text: RegExp) => screen.getByText(text).closest('li')!.textContent;
    expect(rule(/lowercase letter/)).toContain('met');
    expect(rule(/uppercase letter/)).toContain('not yet');
    expect(rule(/10 characters/)).toContain('not yet');
    await user.type(password(), 'DEF12345');
    expect(rule(/uppercase letter/)).not.toContain('not yet');
    expect(screen.getByText(/Strength: strong/i)).toBeTruthy();
  });
});

describe('what the server refuses', () => {
  it('422: each message sits under its field and the first one is focused', async () => {
    server.use(http.post('*/api/v1/auth/register', () => refuse(422, { code: 'validation_error', fields: [{ field: 'email', code: 'invalid_email', message: 'x' }, { field: 'full_name', code: 'too_long', message: 'x' }] })));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user);
    await submit(user);
    await waitFor(() => expect(note(email())).toContain('valid email'));
    expect(note(name())).toContain('Too long');
    expect(document.activeElement).toBe(name());
  });

  it('422 on a field the form does not show still says something', async () => {
    server.use(http.post('*/api/v1/auth/register', () => refuse(422, { code: 'validation_error', fields: [{ field: 'language', code: 'invalid', message: 'x' }] })));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user);
    await submit(user);
    expect((await screen.findByText(/missing or not valid/)).closest('[role="alert"]')).toBeTruthy();
  });

  it.each([
    ['invalid_phone', phone, 'Bangladeshi'],
    ['weak_password', password, 'rules'],
    ['unknown_institution', university, 'from the list'],
  ])('400 %s is shown under its field', async (code, el, words) => {
    server.use(http.post('*/api/v1/auth/register', () => refuse(400, { code })));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user);
    await submit(user);
    await waitFor(() => expect(note(el())).toContain(words));
    expect(el().getAttribute('aria-invalid')).toBe('true');
  });

  it('409 at the last step is explained in words', async () => {
    server.use(
      http.post('*/api/v1/auth/register', registered),
      http.post('*/api/v1/auth/register/method', () => HttpResponse.json({ totp_uri: 'otpauth://totp/x?secret=ABC', totp_secret: 'ABC' })),
      http.post('*/api/v1/auth/register/totp/confirm', () => refuse(409, { code: 'identifier_in_use' })),
    );
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user);
    await submit(user);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    await screen.findByText('Step 3 of 3');
    await user.click(screen.getAllByRole('textbox')[0]);
    await user.paste('123456');
    expect(await screen.findByText(/already has an account/)).toBeTruthy();
  });

  it('500 shows the reference id, to select or copy, and brings the banner into view', async () => {
    server.use(http.post('*/api/v1/auth/register', () => refuse(500, { code: 'server_error', request_id: 'abc123def456' })));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user);
    await submit(user);
    const id = await screen.findByText('abc123def456');
    expect(id.className).toContain('select-all');
    const alert = id.closest('[role="alert"]')!;
    expect(alert.textContent).toContain('Server problem');
    expect(alert.querySelector('button[aria-label="Copy"]')).toBeTruthy();
    expect(scrolled.some((el) => el.contains(alert))).toBe(true);
  });

  it('no connection: says so and offers to try again', async () => {
    server.use(http.post('*/api/v1/auth/register', () => HttpResponse.error()));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fill(user);
    await submit(user);
    expect(await screen.findByText(/Cannot reach the server/)).toBeTruthy();
    server.use(http.post('*/api/v1/auth/register', registered));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Step 2 of 3')).toBeTruthy();
    expect(sent).toHaveLength(2);
  });
});
