// @vitest-environment jsdom
/** Security settings (ways of verifying, backup codes), the verify-email banner, the in-app recovery notice and
 *  the wallet's step-up. The server answers through msw; every request is recorded. */
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotificationBell } from '@/components/NotificationBell';
import { VerifyEmailBanner } from '@/components/VerifyEmailBanner';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { SecurityPage } from './SecurityPage';
import { WalletPage } from './WalletPage';

interface Row { key: string; enabled: boolean; enrolled: boolean; enrolled_at: string | null; last_used_at: string | null }
const row = (key: string, enabled: boolean, enrolled: boolean): Row => ({ key, enabled, enrolled, enrolled_at: enrolled ? '2026-11-01T10:00:00Z' : null, last_used_at: null });
const overview = (rows: Row[]) => http.get('*/api/v1/me/verification', () => HttpResponse.json({ methods: rows, email_verified: rows.some((r) => r.key === 'email_otp' && r.enrolled), verified_via: 'totp', backup_codes_left: 8 }));
const authMethods = (emailOn: boolean) => http.get('*/api/v1/auth/methods', () => HttpResponse.json({ methods: [{ key: 'totp', enabled: true }, { key: 'email_otp', enabled: emailOn }] }));

const server = setupServer(
  http.get('*/api/v1/me/sessions', () => HttpResponse.json([])),
  authMethods(true),
);
const seen: { line: string; body: unknown }[] = [];
server.events.on('request:start', async ({ request }) => {
  const body = request.method === 'POST' ? await request.clone().json().catch(() => null) : null;
  seen.push({ line: `${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`, body });
});
const lines = () => seen.map((s) => s.line);
const bodyOf = (line: string) => seen.find((s) => s.line === line)?.body as Record<string, unknown> | undefined;

const ME: Me = {
  id: 'u1', email: 'p***@gmail.com', phone: '017***', full_name: 'Test Person', username: null, status: 'active', account_type: 'user', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: false,
};

setupDom();
beforeAll(() => {
  // jsdom has <dialog> but not its methods
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  server.listen({ onUnhandledFrame: 'error' });
});
beforeEach(() => useAuth.setState({ me: ME, token: 'tok' }));
afterEach(() => { server.resetHandlers(); seen.length = 0; });
afterAll(() => server.close());

/** The method's row on the security page, found by its heading. */
const card = async (title: string) => (await screen.findByRole('heading', { name: title })).closest('li') as HTMLElement;
/** Everything the mutation cache still holds, as text: secrets must not outlive the screen that showed them. */
const mutationText = (client: QueryClient) => JSON.stringify(client.getMutationCache().getAll().map((m) => m.state));
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const description = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

describe('SecurityPage', () => {
  it('remove button disabled with tooltip on the last method', async () => {
    server.use(overview([row('totp', true, true), row('email_otp', true, false)]));
    renderApp(<SecurityPage />);
    const totp = await card('Authenticator app');
    const remove = within(totp).getByRole('button', { name: 'Remove' }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(description(remove)).toContain('only way of verifying');
    expect(remove.title).toContain('only way of verifying');
    expect(screen.getByRole('heading', { level: 1, name: 'Security' })).toBeTruthy();
  });

  it('remove asks for a code from a different method', async () => {
    server.use(
      overview([row('totp', true, true), row('email_otp', true, true)]),
      http.post('*/api/v1/me/verification/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/me/verification/totp/remove', () => HttpResponse.json({ methods: [row('totp', true, false), row('email_otp', true, true)], email_verified: true, verified_via: 'totp', backup_codes_left: 0 })),
    );
    const user = userEvent.setup();
    renderApp(<SecurityPage />);
    const totp = await card('Authenticator app');
    await user.click(within(totp).getByRole('button', { name: 'Remove' }));
    // the only other method is Gmail: no picker, the authenticator is never offered as its own proof
    const panel = await screen.findByRole('region', { name: /Remove Authenticator app/ });
    expect(within(panel).queryByRole('radio')).toBeNull();
    expect(within(panel).getByText(/Confirm with Gmail code/)).toBeTruthy();
    expect(within(panel).getByText(/backup codes/i)).toBeTruthy(); // says what goes with it
    const confirm = within(panel).getByRole('button', { name: 'Remove for good' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.click(within(panel).getByRole('button', { name: 'Send code' }));
    expect(bodyOf('POST /me/verification/email-otp/send')).toEqual({ purpose: 'sensitive_action' });
    await user.click((await within(panel).findAllByRole('textbox'))[0]);
    await user.paste('246810');
    expect(lines()).not.toContain('POST /me/verification/totp/remove'); // a destructive action waits for the click
    await user.click(confirm);
    await waitFor(() => expect(bodyOf('POST /me/verification/totp/remove')).toEqual({ proof_method: 'email_otp', code: '246810' }));
    expect(await screen.findByText(/Authenticator app was removed/)).toBeTruthy();
  });

  it('admin cannot remove TOTP and is told why', async () => {
    useAuth.setState({ me: { ...ME, account_type: 'admin' } });
    server.use(overview([row('totp', true, true), row('email_otp', true, true)]));
    renderApp(<SecurityPage />);
    const totp = await card('Authenticator app');
    const remove = within(totp).getByRole('button', { name: 'Remove' }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(description(remove)).toContain('Admins must keep the authenticator app');
    // the Gmail code can still go: the authenticator stays
    const gmail = await card('Gmail code');
    expect((within(gmail).getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('add gmail card hidden when email disabled', async () => {
    server.use(overview([row('totp', true, true), row('email_otp', false, false)]));
    renderApp(<SecurityPage />);
    await card('Authenticator app');
    expect(screen.queryByRole('heading', { name: 'Gmail code' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
  });

  it('adds Gmail with an enrol code and marks the address verified', async () => {
    server.use(
      overview([row('totp', true, true), row('email_otp', true, false)]),
      http.post('*/api/v1/me/verification/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/me/verification/email-otp/enrol', () => HttpResponse.json({ methods: [row('totp', true, true), row('email_otp', true, true)], email_verified: true, verified_via: 'totp', backup_codes_left: 8 })),
    );
    const user = userEvent.setup();
    renderApp(<SecurityPage />);
    await user.click(within(await card('Gmail code')).getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Send code' }));
    expect(bodyOf('POST /me/verification/email-otp/send')).toEqual({ purpose: 'enrol' });
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('135790');
    await waitFor(() => expect(bodyOf('POST /me/verification/email-otp/enrol')).toEqual({ code: '135790' }));
    await waitFor(() => expect(useAuth.getState().me?.email_verified).toBe(true));
  });

  it('adds the authenticator after a step-up with Gmail and shows the backup codes', async () => {
    server.use(
      overview([row('totp', true, false), row('email_otp', true, true)]),
      http.post('*/api/v1/me/verification/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/me/verification/totp/start', () => HttpResponse.json({ setup_token: 'set-1', totp_uri: 'otpauth://totp/x?secret=ABC', totp_secret: 'ABC' })),
      http.post('*/api/v1/me/verification/totp/confirm', () => HttpResponse.json({ backup_codes: ['aaaa-1111', 'bbbb-2222'] })),
    );
    const user = userEvent.setup();
    renderApp(<SecurityPage />);
    await user.click(within(await card('Authenticator app')).getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Send code' }));
    expect(bodyOf('POST /me/verification/email-otp/send')).toEqual({ purpose: 'sensitive_action' });
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('112233');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(bodyOf('POST /me/verification/totp/start')).toEqual({ proof_method: 'email_otp', code: '112233' });
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('445566');
    expect(await screen.findByText('aaaa-1111')).toBeTruthy();
    expect(bodyOf('POST /me/verification/totp/confirm')).toEqual({ setup_token: 'set-1', code: '445566' });
  });

  it('regenerating backup codes asks for a code first', async () => {
    server.use(
      overview([row('totp', true, true), row('email_otp', false, false)]),
      http.post('*/api/v1/me/backup-codes/regenerate', () => HttpResponse.json({ backup_codes: ['cccc-3333'] })),
    );
    const user = userEvent.setup();
    renderApp(<SecurityPage />);
    await user.click(await screen.findByRole('button', { name: 'Make new backup codes' }));
    const panel = await screen.findByRole('region', { name: /Make new backup codes/ });
    expect(within(panel).getByText(/old codes stop working/i)).toBeTruthy();
    await user.click(within(panel).getAllByRole('textbox')[0]);
    await user.paste('778899');
    expect(lines()).not.toContain('POST /me/backup-codes/regenerate');
    await user.click(within(panel).getByRole('button', { name: 'Make new codes' }));
    expect(await screen.findByText('cccc-3333')).toBeTruthy();
    expect(bodyOf('POST /me/backup-codes/regenerate')).toEqual({ proof_method: 'totp', code: '778899' });
  });
});

describe('secrets leave the mutation cache', () => {
  it('new backup codes are dropped once saved, and when the page goes away', async () => {
    server.use(
      overview([row('totp', true, true), row('email_otp', false, false)]),
      http.post('*/api/v1/me/backup-codes/regenerate', () => HttpResponse.json({ backup_codes: ['dddd-4444'] })),
    );
    const make = async (client: QueryClient) => {
      const user = userEvent.setup();
      const view = renderApp(<SecurityPage />, client);
      await user.click(await screen.findByRole('button', { name: 'Make new backup codes' }));
      const panel = await screen.findByRole('region', { name: /Make new backup codes/ });
      await user.click(within(panel).getAllByRole('textbox')[0]);
      await user.paste('778899');
      await user.click(within(panel).getByRole('button', { name: 'Make new codes' }));
      expect(await screen.findByText('dddd-4444')).toBeTruthy();
      return { user, view };
    };
    const saved = newClient();
    const a = await make(saved);
    await a.user.click(screen.getByRole('button', { name: 'I saved them' }));
    await waitFor(() => expect(mutationText(saved)).not.toContain('dddd-4444'));
    a.view.unmount();

    const left = newClient();
    const b = await make(left);
    b.view.unmount(); // navigated away with the codes on screen
    await waitFor(() => expect(mutationText(left)).not.toContain('dddd-4444'));
  });

  it('the authenticator setup secret is dropped once the setup is done', async () => {
    server.use(
      overview([row('totp', true, false), row('email_otp', true, true)]),
      http.post('*/api/v1/me/verification/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/me/verification/totp/start', () => HttpResponse.json({ setup_token: 'set-2', totp_uri: 'otpauth://totp/x?secret=SECRETXYZ', totp_secret: 'SECRETXYZ' })),
      http.post('*/api/v1/me/verification/totp/confirm', () => HttpResponse.json({ backup_codes: ['eeee-5555'] })),
    );
    const client = newClient();
    const user = userEvent.setup();
    renderApp(<SecurityPage />, client);
    await user.click(within(await card('Authenticator app')).getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Send code' }));
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('112233');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('445566');
    expect(await screen.findByText('eeee-5555')).toBeTruthy();
    await waitFor(() => expect(mutationText(client)).not.toContain('SECRETXYZ'));
  });
});

describe('VerifyEmailBanner', () => {
  it('verify-email banner only when enabled and unverified', async () => {
    server.use(authMethods(false));
    const off = renderApp(<VerifyEmailBanner />);
    await waitFor(() => expect(lines()).toContain('GET /auth/methods'));
    expect(screen.queryByRole('link', { name: /Verify Gmail/ })).toBeNull();
    off.unmount();

    server.use(authMethods(true));
    useAuth.setState({ me: { ...ME, email_verified: true } });
    const verified = renderApp(<VerifyEmailBanner />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('link', { name: /Verify Gmail/ })).toBeNull();
    verified.unmount();

    useAuth.setState({ me: { ...ME, email_verified: false } });
    const on = renderApp(<VerifyEmailBanner />);
    const link = await screen.findByRole('link', { name: /Verify Gmail/ });
    expect(link.getAttribute('href')).toBe('/app/settings/security?add=email_otp');
    on.unmount();
  });

  it('can be dismissed for the session without storing anything', async () => {
    const before = window.localStorage.length;
    const user = userEvent.setup();
    const first = renderApp(<VerifyEmailBanner />);
    await screen.findByRole('link', { name: /Verify Gmail/ });
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('link', { name: /Verify Gmail/ })).toBeNull();
    first.unmount();
    renderApp(<VerifyEmailBanner />); // another layout mounts it again: still dismissed
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('link', { name: /Verify Gmail/ })).toBeNull();
    expect(window.localStorage.length).toBe(before);
  });

  it('a dismissal does not carry over to another account in the same tab', async () => {
    const user = userEvent.setup();
    useAuth.setState({ me: { ...ME, id: 'first-account' } });
    const first = renderApp(<VerifyEmailBanner />);
    await screen.findByRole('link', { name: /Verify Gmail/ });
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    first.unmount();
    useAuth.setState({ me: { ...ME, id: 'second-account' } }); // signed out, someone else signed in
    const second = renderApp(<VerifyEmailBanner />);
    expect(await screen.findByRole('link', { name: /Verify Gmail/ })).toBeTruthy();
    second.unmount();
    useAuth.setState({ me: { ...ME, id: 'first-account' } }); // the first account's choice is kept
    renderApp(<VerifyEmailBanner />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('link', { name: /Verify Gmail/ })).toBeNull();
  });
});

describe('recovery_approved notice', () => {
  const RID = '11111111-2222-3333-4444-555555555555';
  const notices = http.get('*/api/v1/notifications', () => HttpResponse.json([
    { id: 'n1', type: 'recovery_approved', title_key: 'notice.recovery_approved', body_key: null, payload: { recovery_id: RID, usable_after: '2026-12-01 10:00' }, target: { kind: 'security', id: null, route: '/app/settings/security' }, read: false, read_at: null, created_at: '2026-11-30T10:00:00Z' },
  ]));

  it('recovery notice cancel calls the right endpoint', async () => {
    server.use(authMethods(false), notices, http.post(`*/api/v1/me/recovery/${RID}/cancel`, () => HttpResponse.json({ status: 'cancelled' })));
    const user = userEvent.setup();
    renderApp(<NotificationBell />);
    await user.click(screen.getByRole('button', { name: /Notifications/ }));
    await user.click(await screen.findByRole('button', { name: 'Cancel this recovery' }));
    expect(lines()).not.toContain(`POST /me/recovery/${RID}/cancel`); // asks first
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText('The recovery was cancelled.')).toBeTruthy();
    expect(lines()).toContain(`POST /me/recovery/${RID}/cancel`);
    // started with a recovery key (Gmail off): the finish page is linked
    expect(screen.getByRole('link', { name: /Finish an approved recovery/ }).getAttribute('href')).toBe('/recover/complete');
  });

  it('no finish link when the recovery came by email', async () => {
    server.use(authMethods(true), notices);
    const user = userEvent.setup();
    renderApp(<NotificationBell />);
    await user.click(screen.getByRole('button', { name: /Notifications/ }));
    await screen.findByRole('button', { name: 'Cancel this recovery' });
    expect(screen.queryByRole('link', { name: /Finish an approved recovery/ })).toBeNull();
  });
});

describe('WalletPage step-up', () => {
  const wallet = http.get('*/api/v1/wallet', () => HttpResponse.json({ courier_balance: '0.00', seller_balance: '0.00', payout_minimum: '500.00', payout_account: null, payouts: [] }));

  it('wallet offers only enrolled methods', async () => {
    server.use(wallet, overview([row('totp', true, true), row('email_otp', true, false)]));
    renderApp(<WalletPage />);
    expect(await screen.findByText(/Confirm with Authenticator app/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/Gmail code/)).toBeNull();
  });

  it('pays out to a wallet confirmed with a Gmail code', async () => {
    server.use(
      wallet, overview([row('totp', true, true), row('email_otp', true, true)]),
      http.post('*/api/v1/me/verification/email-otp/send', () => HttpResponse.json({ resend_after: 60 })),
      http.post('*/api/v1/wallet/payout-account', () => HttpResponse.json({ status: 'ok' })),
    );
    const user = userEvent.setup();
    renderApp(<WalletPage />);
    expect(await screen.findAllByRole('radio')).toHaveLength(2);
    await user.click(screen.getByRole('radio', { name: /Gmail code/ }));
    await user.type(screen.getByLabelText('Wallet number'), '01711111111');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(bodyOf('POST /me/verification/email-otp/send')).toEqual({ purpose: 'sensitive_action' });
    await user.click((await screen.findAllByRole('textbox', { name: /Digit/ }))[0]);
    await user.paste('123456');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodyOf('POST /wallet/payout-account')).toEqual({ method: 'bkash', number: '01711111111', totp_code: '123456', verify_method: 'email_otp' }));
  });
});
