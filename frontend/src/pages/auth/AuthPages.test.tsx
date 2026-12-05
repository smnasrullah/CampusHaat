// @vitest-environment jsdom
/** Sign-up, login, password reset, recovery and the Gmail claim, on the method-agnostic contract. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { VerificationMethodInfo } from '@/lib/api';
import { renderApp, setupDom } from '@/test/setup';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './AuthPages';
import { ClaimEmailPage, RecoverStartPage, RecoverVerifyPage } from './RecoveryPages';

vi.mock('@/lib/session', () => ({ completeLogin: vi.fn(async () => ({ account_type: 'user', status: 'active', approval_status: null })) }));

const TOTP: VerificationMethodInfo = { key: 'totp', enabled: true };
const EMAIL_OFF: VerificationMethodInfo = { key: 'email_otp', enabled: false };
const EMAIL_ON: VerificationMethodInfo = { key: 'email_otp', enabled: true };

const CONFIG = { captcha: 'disabled', turnstile_site_key: null, email_otp_minutes: 10, registration_hours: 48 };
const methods = (list: VerificationMethodInfo[]) => http.get('*/api/v1/auth/methods', () => HttpResponse.json({ methods: list }));
const server = setupServer(
  http.get('*/api/v1/auth/config', () => HttpResponse.json(CONFIG)),
  http.get('*/api/v1/institutions', () => HttpResponse.json([
    { id: 'du', name_en: 'University of Dhaka', name_bn: null, short_name: null, kind: 'public_university', city: 'Dhaka', area_id: null, slug: 'du', district: { name_en: 'Dhaka', name_bn: null } },
  ])),
  methods([TOTP, EMAIL_OFF]),
);

/** Every request the page made, as "METHOD /path" plus its JSON body. */
const seen: { line: string; body: unknown }[] = [];
server.events.on('request:start', async ({ request }) => {
  const body = request.method === 'POST' ? await request.clone().json().catch(() => null) : null;
  seen.push({ line: `${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`, body });
});
const lines = () => seen.map((s) => s.line);
const bodyOf = (line: string) => seen.find((s) => s.line === line)?.body as Record<string, unknown> | undefined;
const err = (status: number, code: string) => HttpResponse.json({ detail: { code } }, { status });

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); seen.length = 0; });
afterAll(() => server.close());

function renderAt(ui: ReactElement, entry: { pathname: string; search?: string; state?: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}>{ui}</MemoryRouter></QueryClientProvider>);
}

async function fillSignUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Full name'), 'Test Person');
  await user.type(screen.getByLabelText('Email'), 'person@gmail.com');
  await user.type(screen.getByLabelText('Mobile number', { exact: false }), '01711111111');
  await user.type(screen.getByLabelText('Password', { exact: false }), 'Aa1aaaaaaaaa');
  await user.click(screen.getByRole('combobox', { name: /University/ }));
  await user.click(await screen.findByRole('option', { name: /University of Dhaka/ }));
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('RegisterPage', () => {
  it('says on the form that the phone number is never verified by SMS', () => {
    renderApp(<RegisterPage />);
    expect(screen.getByText(/never verified by SMS/i)).toBeTruthy();
  });

  it('register step 2 lists totp only when email disabled', async () => {
    server.use(http.post('*/api/v1/auth/register', () => HttpResponse.json({ registration_token: 'reg-token-123', expires_at: '2026-12-02T00:00:00Z', methods: ['totp'] }, { status: 202 })));
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fillSignUp(user);
    expect(await screen.findByText('Step 2 of 3')).toBeTruthy();
    const totp = screen.getByRole('radio', { name: /Authenticator app/ }) as HTMLInputElement;
    expect(totp.disabled).toBe(false);
    expect(totp.checked).toBe(true); // the only enabled method is preselected, but the step is still shown
    const email = screen.getByRole('radio', { name: /Gmail code/ }) as HTMLInputElement;
    expect(email.disabled).toBe(true);
    expect(screen.getByText('Coming soon')).toBeTruthy();
    expect(screen.getAllByRole('radio').filter((r) => !(r as HTMLInputElement).disabled)).toHaveLength(1);
    expect(lines()).not.toContain('POST /auth/register/method'); // nothing chosen until the person continues

    server.use(http.post('*/api/v1/auth/register/method', () => HttpResponse.json({ totp_uri: 'otpauth://totp/x?secret=ABC', totp_secret: 'ABC' })));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Step 3 of 3')).toBeTruthy();
    expect(bodyOf('POST /auth/register/method')).toEqual({ registration_token: 'reg-token-123', method: 'totp' });

    server.use(http.post('*/api/v1/auth/register/totp/confirm', () => HttpResponse.json({ access_token: 'acc', token_type: 'bearer', must_change_password: false, backup_codes: ['aaaa-1111'] })));
    await user.click(screen.getAllByRole('textbox')[0]);
    await user.paste('123456');
    expect(await screen.findByText('Save your backup codes')).toBeTruthy();
    expect(bodyOf('POST /auth/register/totp/confirm')).toEqual({ registration_token: 'reg-token-123', code: '123456' });
  });

  it('register handles email_verification_required by switching to the email method', async () => {
    server.use(
      methods([TOTP, EMAIL_ON]),
      http.post('*/api/v1/auth/register', () => HttpResponse.json({ registration_token: 'reg-token-123', expires_at: '2026-12-02T00:00:00Z', methods: ['totp', 'email_otp'] }, { status: 202 })),
      http.post('*/api/v1/auth/register/method', () => err(400, 'email_verification_required')),
    );
    const user = userEvent.setup();
    renderApp(<RegisterPage />);
    await fillSignUp(user);
    await user.click(await screen.findByText('Authenticator app'));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toContain('must be confirmed with a code sent to it');
    expect((screen.getByRole('radio', { name: /Gmail code/ }) as HTMLInputElement).checked).toBe(true);

    // the email path sends nothing until asked, then verifies at six digits
    server.use(
      http.post('*/api/v1/auth/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/auth/register/email-otp/verify', () => HttpResponse.json({ access_token: 'acc', token_type: 'bearer', must_change_password: false, backup_codes: null })),
    );
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Send code' }));
    expect(bodyOf('POST /auth/email-otp/send')).toEqual({ purpose: 'signup', registration_token: 'reg-token-123' });
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('654321');
    await waitFor(() => expect(bodyOf('POST /auth/register/email-otp/verify')).toEqual({ registration_token: 'reg-token-123', code: '654321' }));
  });
});

describe('LoginPage', () => {
  const login = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText('Email or mobile number'), 'person@gmail.com');
    await user.type(screen.getByLabelText('Password'), 'Aa1aaaaaaaaa');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
  };

  it('login shows picker only for users with two methods', async () => {
    server.use(http.post('*/api/v1/auth/login', () => HttpResponse.json({ next: 'verify', mfa_token: 'mfa', methods: [{ key: 'totp', last_used_at: null }], default_method: 'totp' })));
    const user = userEvent.setup();
    const one = renderApp(<LoginPage />);
    await login(user);
    expect(await screen.findAllByRole('textbox')).toHaveLength(6);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    one.unmount();

    server.use(http.post('*/api/v1/auth/login', () => HttpResponse.json({
      next: 'verify', mfa_token: 'mfa', methods: [{ key: 'email_otp', last_used_at: '2026-11-29T00:00:00Z' }, { key: 'totp', last_used_at: null }], default_method: 'email_otp',
    })));
    renderApp(<LoginPage />);
    await login(user);
    await screen.findByRole('radiogroup');
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    // the person's own methods: the sign-up note about the phone number is off-topic here
    expect(screen.queryByText(/never verified by SMS/i)).toBeNull();
    expect((screen.getByRole('radio', { name: /Gmail code/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Send code' })).toBeTruthy();

    server.use(http.post('*/api/v1/auth/login/verify', () => HttpResponse.json({ access_token: 'acc', token_type: 'bearer', must_change_password: false })));
    await user.click(screen.getByText('Authenticator app'));
    await user.click(screen.getAllByRole('textbox')[0]);
    await user.paste('123456');
    await waitFor(() => expect(bodyOf('POST /auth/login/verify')).toEqual({ mfa_token: 'mfa', method: 'totp', code: '123456' }));
  });

  it('lets a TOTP user log in with a backup code', async () => {
    server.use(
      http.post('*/api/v1/auth/login', () => HttpResponse.json({ next: 'verify', mfa_token: 'mfa', methods: [{ key: 'totp', last_used_at: null }], default_method: 'totp' })),
      http.post('*/api/v1/auth/login/verify', () => HttpResponse.json({ access_token: 'acc', token_type: 'bearer', must_change_password: false })),
    );
    const user = userEvent.setup();
    renderApp(<LoginPage />);
    await login(user);
    await user.click(await screen.findByRole('button', { name: 'Use a backup code instead' }));
    await user.type(screen.getByLabelText('Backup code'), 'abcd-1234');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(bodyOf('POST /auth/login/verify')).toEqual({ mfa_token: 'mfa', method: 'backup_code', code: 'abcd-1234' }));
  });

  it('login no_method_available shows the support message', async () => {
    server.use(http.post('*/api/v1/auth/login', () => err(403, 'no_method_available')));
    const user = userEvent.setup();
    renderApp(<LoginPage />);
    await login(user);
    expect((await screen.findByRole('alert')).textContent).toContain('Please contact support');
    expect(screen.queryAllByRole('textbox').length).toBe(1); // still on the password form
  });
});

describe('ForgotPasswordPage', () => {
  it('forgot page never asks the server which methods an account has', async () => {
    server.use(methods([TOTP, EMAIL_ON]), http.post('*/api/v1/auth/password/reset', () => new HttpResponse(null, { status: 204 })));
    const user = userEvent.setup();
    renderApp(<ForgotPasswordPage />);
    await user.type(screen.getByLabelText('Email or mobile number'), 'person@gmail.com');
    await screen.findByRole('radiogroup');
    expect(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).disabled)).toEqual([false, false]); // every enabled method
    expect(screen.getByRole('button', { name: 'Use a backup code instead' })).toBeTruthy();
    expect(lines().filter((l) => l !== 'GET /auth/methods')).toEqual([]);

    await user.click(screen.getAllByRole('textbox')[1]); // first box after the identifier
    await user.paste('123456');
    await user.type(screen.getByLabelText('New password', { exact: false }), 'Bb2bbbbbbbbb');
    expect(lines().filter((l) => l !== 'GET /auth/methods')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(bodyOf('POST /auth/password/reset')).toEqual({ identifier: 'person@gmail.com', account_type: 'user', method: 'totp', code: '123456', new_password: 'Bb2bbbbbbbbb' }));
    expect(lines().filter((l) => l !== 'GET /auth/methods')).toEqual(['POST /auth/password/reset']);
  });

  it('sends the email code and resets with exactly the identifier that was typed', async () => {
    server.use(
      methods([TOTP, EMAIL_ON]),
      http.post('*/api/v1/auth/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/auth/password/reset', () => new HttpResponse(null, { status: 204 })),
    );
    const typed = ' Person.Name@Gmail.com ';
    const user = userEvent.setup();
    renderApp(<ForgotPasswordPage />);
    await user.type(screen.getByLabelText('Email or mobile number'), typed);
    await user.click(await screen.findByText('Gmail code'));
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(bodyOf('POST /auth/email-otp/send')).toEqual({ purpose: 'password_reset', identifier: typed, account_type: 'user' }));
    await user.click((await screen.findAllByRole('textbox'))[1]);
    await user.paste('777888');
    await user.type(screen.getByLabelText('New password', { exact: false }), 'Bb2bbbbbbbbb');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(bodyOf('POST /auth/password/reset')).toEqual({ identifier: typed, account_type: 'user', method: 'email_otp', code: '777888', new_password: 'Bb2bbbbbbbbb' }));
  });

  it('offers only switched-on methods', async () => {
    renderApp(<ForgotPasswordPage />);
    await screen.findByRole('radiogroup');
    expect((screen.getByRole('radio', { name: /Gmail code/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('radio', { name: /Authenticator app/ }) as HTMLInputElement).checked).toBe(true);
  });
});

describe('Recovery', () => {
  it('shows the recovery key the server returned and says to keep it safe', async () => {
    server.use(http.post('*/api/v1/auth/recovery/start', () => HttpResponse.json({ status: 'sent', recovery_token: 'R'.repeat(43) }, { status: 202 })));
    const user = userEvent.setup();
    renderApp(<RecoverStartPage />);
    await user.type(screen.getByLabelText('Email or mobile number'), 'person@gmail.com');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('R'.repeat(43))).toBeTruthy();
    expect(screen.getByText(/keep it somewhere safe, like a password/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });

  it('says to open the email when the server mailed a link instead', async () => {
    server.use(http.post('*/api/v1/auth/recovery/start', () => HttpResponse.json({ status: 'sent' }, { status: 202 })));
    const user = userEvent.setup();
    renderApp(<RecoverStartPage />);
    await user.type(screen.getByLabelText('Email or mobile number'), 'person@gmail.com');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText(/we sent an email/i)).toBeTruthy();
    expect(screen.queryByText(/SMS/)).toBeNull();
  });

  it('verify sends the kept key, the NID and the password, and no SMS code', async () => {
    server.use(http.post('*/api/v1/auth/recovery/verify', () => HttpResponse.json({ status: 'pending_admin' }, { status: 202 })));
    const user = userEvent.setup();
    renderAt(<RecoverVerifyPage />, { pathname: '/recover/verify', state: { token: 'K'.repeat(43) } });
    expect(screen.queryByLabelText('Recovery key')).toBeNull(); // the key came with the page
    await user.type(screen.getByLabelText('NID number'), '1234567890');
    await user.type(screen.getByLabelText('Password'), 'Aa1aaaaaaaaa');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(bodyOf('POST /auth/recovery/verify')).toEqual({ token: 'K'.repeat(43), nid_number: '1234567890', password: 'Aa1aaaaaaaaa' }));
    expect(await screen.findByText(/Request submitted/)).toBeTruthy();
  });

  it('verify asks for the key when it did not come with the page', () => {
    renderAt(<RecoverVerifyPage />, { pathname: '/recover/verify' });
    expect(screen.getByLabelText('Recovery key')).toBeTruthy();
  });
});

describe('ClaimEmailPage', () => {
  it('explains the feature is not available while email codes are off', async () => {
    renderApp(<ClaimEmailPage />);
    expect(await screen.findByText(/not available yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send code' })).toBeNull();
  });

  it('mails a code, verifies it and says an admin will decide', async () => {
    server.use(
      methods([TOTP, EMAIL_ON]),
      http.post('*/api/v1/auth/email-claim/start', () => HttpResponse.json({ resend_after: 60 }, { status: 202 })),
      http.post('*/api/v1/auth/email-claim/verify', () => HttpResponse.json({ status: 'pending_admin' })),
    );
    const user = userEvent.setup();
    renderApp(<ClaimEmailPage />);
    await user.type(await screen.findByLabelText('Email'), 'mine@gmail.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('246810');
    expect(await screen.findByText(/An admin will review/)).toBeTruthy();
    expect(bodyOf('POST /auth/email-claim/start')).toEqual({ email: 'mine@gmail.com' });
    expect(bodyOf('POST /auth/email-claim/verify')).toEqual({ email: 'mine@gmail.com', code: '246810' });
  });

  it('explains the feature is not available when the server says method_disabled', async () => {
    server.use(methods([TOTP, EMAIL_ON]), http.post('*/api/v1/auth/email-claim/start', () => err(404, 'method_disabled')));
    const user = userEvent.setup();
    renderApp(<ClaimEmailPage />);
    await user.type(await screen.findByLabelText('Email'), 'mine@gmail.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText(/not available yet/)).toBeTruthy();
  });
});
