// @vitest-environment jsdom
/** Admin: a user's ways of verifying (never secrets) with the reset dialog, and the Gmail claims queue. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminEmailClaims, AdminRecovery, AdminUsers } from './AdminPages';

const server = setupServer();
const seen: { line: string; body: unknown }[] = [];
server.events.on('request:start', async ({ request }) => {
  const body = request.method === 'POST' ? await request.clone().json().catch(() => null) : null;
  seen.push({ line: `${request.method} ${new URL(request.url).pathname.replace('/api/v1', '')}`, body });
});
const lines = () => seen.map((s) => s.line);
const bodyOf = (line: string) => seen.find((s) => s.line === line)?.body as Record<string, unknown> | undefined;

const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const UID = '99999999-8888-7777-6666-555555555555';

setupDom();
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  server.listen({ onUnhandledFrame: 'error' });
});
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => { server.resetHandlers(); seen.length = 0; });
afterAll(() => server.close());

describe('AdminUsers verification panel', () => {
  it('shows the methods without secrets and resets with a reason and the admin code', async () => {
    server.use(
      http.get('*/api/v1/admin/users', () => HttpResponse.json([{ id: UID, full_name: 'Some User', email: 's***@gmail.com', phone: '017', status: 'active', account_type: 'user' }])),
      http.get(`*/api/v1/admin/users/${UID}/verification`, () => HttpResponse.json({
        verified_via: 'totp', email_verified_at: null,
        methods: [{ key: 'totp', enrolled_at: '2026-11-01T10:00:00Z', last_used_at: '2026-11-20T10:00:00Z', disabled_at: null }],
      })),
      http.post(`*/api/v1/admin/users/${UID}/verification/reset`, () => HttpResponse.json({ status: 'pending_verify' })),
    );
    const user = userEvent.setup();
    renderApp(<AdminUsers />);
    await user.click(await screen.findByRole('button', { name: 'Verification' }));
    const dialog = await screen.findByRole('dialog', { name: /Verification: Some User/ });
    expect((await within(dialog).findAllByText('Authenticator app')).length).toBe(2); // verified with, and the one method
    expect(within(dialog).getByText('Not verified')).toBeTruthy(); // email_verified_at is null
    await user.click(within(dialog).getByRole('button', { name: 'Reset ways of verifying' }));
    const reset = within(dialog).getByRole('button', { name: 'Reset now' }) as HTMLButtonElement;
    expect(reset.disabled).toBe(true);
    await user.type(within(dialog).getByLabelText('Reason'), 'lost phone, NID checked');
    await user.click(within(dialog).getAllByRole('textbox', { name: /Digit/ })[0]);
    await user.paste('123456');
    expect(lines()).not.toContain(`POST /admin/users/${UID}/verification/reset`);
    await user.click(reset);
    await waitFor(() => expect(bodyOf(`POST /admin/users/${UID}/verification/reset`)).toEqual({ reason: 'lost phone, NID checked', totp_code: '123456' }));
  });

  it('shows the reset error by its code', async () => {
    server.use(
      http.get('*/api/v1/admin/users', () => HttpResponse.json([{ id: UID, full_name: 'Some User', email: 's', phone: '017', status: 'pending_kyc', account_type: 'delivery' }])),
      http.get(`*/api/v1/admin/users/${UID}/verification`, () => HttpResponse.json({ verified_via: null, email_verified_at: null, methods: [] })),
      http.post(`*/api/v1/admin/users/${UID}/verification/reset`, () => HttpResponse.json({ detail: { code: 'nid_not_approved' } }, { status: 400 })),
    );
    const user = userEvent.setup();
    renderApp(<AdminUsers />);
    await user.click(await screen.findByRole('button', { name: 'Verification' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Reset ways of verifying' }));
    await user.type(within(dialog).getByLabelText('Reason'), 'no reason really');
    await user.click(within(dialog).getAllByRole('textbox', { name: /Digit/ })[0]);
    await user.paste('123456');
    await user.click(within(dialog).getByRole('button', { name: 'Reset now' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/NID/);
  });
});

describe('AdminEmailClaims', () => {
  const claim = (id: string, open: boolean) => ({
    id, email: 'v***@gmail.com', status: 'pending_admin', ip: '1.2.3.4', created_at: '2026-11-29T10:00:00Z', reviewed_at: null, reject_reason: null,
    target_user_id: UID, target_full_name: `Holder ${id}`, target_status: 'active', target_created_at: '2026-10-01T10:00:00Z', target_last_login_at: null, target_verified_via: 'totp',
    has_open_business: open,
  });

  it('approve is disabled with a warning while the account has open business; approve asks first', async () => {
    server.use(
      http.get('*/api/v1/admin/email-claims', () => HttpResponse.json([claim('c1', true), claim('c2', false)])),
      http.post('*/api/v1/admin/email-claims/c2/approve', () => HttpResponse.json({ status: 'approved' })),
    );
    const user = userEvent.setup();
    renderApp(<AdminEmailClaims />);
    const busy = (await screen.findAllByText('Holder c1'))[0].closest('tr, li, [data-row]') as HTMLElement;
    expect(within(busy).getAllByText(/open orders/i).length).toBeGreaterThan(0);
    expect((within(busy).getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);

    const free = screen.getAllByText('Holder c2')[0].closest('tr, li, [data-row]') as HTMLElement;
    await user.click(within(free).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/closes the account/i)).toBeTruthy();
    // the admin's authenticator code is required (step-up) before anything is sent
    const go = within(dialog).getByRole('button', { name: 'Approve and close the account' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    await user.click(within(dialog).getAllByRole('textbox', { name: /Digit/ })[0]);
    await user.paste('654321');
    expect(lines()).not.toContain('POST /admin/email-claims/c2/approve');
    await user.click(go);
    await waitFor(() => expect(bodyOf('POST /admin/email-claims/c2/approve')).toEqual({ totp_code: '654321' }));
  });

  it('reject needs a reason', async () => {
    server.use(
      http.get('*/api/v1/admin/email-claims', () => HttpResponse.json([claim('c2', false)])),
      http.post('*/api/v1/admin/email-claims/c2/reject', () => HttpResponse.json({ status: 'rejected' })),
    );
    const user = userEvent.setup();
    renderApp(<AdminEmailClaims />);
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Reason'), 'holder proved it');
    await user.click(within(dialog).getByRole('button', { name: 'Reject claim' }));
    await waitFor(() => expect(bodyOf('POST /admin/email-claims/c2/reject')).toEqual({ reason: 'holder proved it' }));
  });
});

describe('AdminRecovery', () => {
  const RID = '11111111-2222-3333-4444-555555555555';
  const request = (factors: Record<string, boolean>) => ({
    id: RID, user_id: UID, full_name: 'Lost Phone', status: 'pending_admin', factors, account_status: 'active', account_created_at: '2026-10-01T10:00:00Z',
    last_login_at: null, ip: '1.2.3.4', user_agent: 'ua', created_at: '2026-11-29T10:00:00Z', usable_after: null,
  });
  const open = async (factors: Record<string, boolean>) => {
    server.use(
      http.get('*/api/v1/admin/recovery', () => HttpResponse.json([request(factors)])),
      http.get(`*/api/v1/admin/recovery/${RID}`, () => HttpResponse.json({ request: request(factors), recent_events: [] })),
    );
    const user = userEvent.setup();
    renderApp(<AdminRecovery />);
    await user.click(await screen.findByRole('button', { name: 'View' }));
    return screen.findByRole('dialog');
  };

  it('with Gmail codes off (no email check) a request that passed every check can be approved; no SMS check is shown', async () => {
    const dialog = await open({ nid: true, password: true, account_open: true });
    await within(dialog).findByText(/NID matches/);
    expect(within(dialog).queryByText(/SMS/)).toBeNull();
    expect(within(dialog).queryByText(/Email link/)).toBeNull();
    expect((within(dialog).getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a failed or missing core check keeps approve disabled', async () => {
    const dialog = await open({ email: true, nid: false, password: true, account_open: true });
    await within(dialog).findByText(/Email link/);
    expect((within(dialog).getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
