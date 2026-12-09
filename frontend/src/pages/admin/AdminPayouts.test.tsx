// @vitest-environment jsdom
/** Admin payouts: a payout that never arrived is marked failed with a reason and the authenticator code. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminPayouts } from './AdminPages';

const server = setupServer();
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const PAID = {
  id: 'po1', payee_id: '99999999-8888-7777-6666-555555555555', payee_kind: 'courier', amount: '120.00', method: 'bkash', status: 'paid',
  trx_id: 'BPFIRST001', paid_at: '2026-12-08T10:00:00Z', failed_at: null, failed_reason: null,
};
const FAILED = { ...PAID, id: 'po2', trx_id: 'BPOLD00001', status: 'failed', failed_at: '2026-12-08T12:00:00Z', failed_reason: 'Number does not exist' };

const sent: { body: Record<string, unknown>; key: string | null }[] = [];
setupDom();
beforeAll(async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  server.listen({ onUnhandledFrame: 'error' });
  await i18n.changeLanguage('en');
});
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => { server.resetHandlers(); sent.length = 0; });
afterAll(() => server.close());

function serve() {
  let rows = [PAID, FAILED];
  server.use(
    http.get('*/api/v1/admin/payouts/due', () => HttpResponse.json([])),
    http.get('*/api/v1/admin/payouts', () => HttpResponse.json(rows)),
    http.post('*/api/v1/admin/payouts/po1/fail', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      sent.push({ body, key: request.headers.get('Idempotency-Key') });
      if (body.totp_code === '000000') return HttpResponse.json({ detail: { code: 'invalid_code', message: 'x' } }, { status: 403 });
      rows = [{ ...PAID, status: 'failed', failed_at: '2026-12-09T10:00:00Z', failed_reason: String(body.reason) }, FAILED];
      return HttpResponse.json(rows[0]);
    }),
  );
}

const rowOf = async (trx: string) => (await screen.findAllByText(new RegExp(trx)))[0].closest<HTMLElement>('tr, li')!;
const markFailed = () => i18n.t('admin.markFailed');

describe('AdminPayouts history', () => {
  it('marks a paid payout failed with a reason and the code', async () => {
    serve();
    renderApp(<AdminPayouts />);
    expect(within(await rowOf('BPOLD00001')).queryByRole('button', { name: markFailed() })).toBeNull();
    expect(within(await rowOf('BPOLD00001')).getByText('Number does not exist')).toBeTruthy();
    await userEvent.click(within(await rowOf('BPFIRST001')).getByRole('button', { name: markFailed() }));

    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getAllByRole('button', { name: markFailed() }).at(-1)!;
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(dialog).getByLabelText(i18n.t('common.reason')), 'Number does not exist');
    expect((submit as HTMLButtonElement).disabled).toBe(true);  // no code yet
    const digits = within(dialog).getAllByRole('textbox').filter((i) => i.getAttribute('inputmode') === 'numeric');
    await userEvent.click(digits[0]);
    await userEvent.paste('000000');
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(submit);

    // a wrong code: the dialog stays open with the error, the code is cleared
    expect(await within(dialog).findByText(i18n.t('errors.invalid_code'))).toBeTruthy();
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(digits[0]);
    await userEvent.paste('123456');
    await userEvent.click(submit);

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual({ reason: 'Number does not exist', totp_code: '123456' });
    expect(sent[0].key).toBeTruthy();
    expect(sent[1].key).toBe(sent[0].key);  // the same action retried: the same Idempotency-Key
    await waitFor(() => expect(within(screen.getAllByText(/BPFIRST001/)[0].closest<HTMLElement>('tr, li')!).getByText(i18n.t('admin.payoutStatus.failed'))).toBeTruthy());
  });
});
