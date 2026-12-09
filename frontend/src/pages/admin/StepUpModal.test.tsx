// @vitest-environment jsdom
/** An admin action the server answers with step_up_required asks for the authenticator code, then sends the same
 *  request again (same path, same Idempotency-Key) with the code. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import '@/i18n/audit';
import { useAct } from './shared';
import { StepUpModal } from './StepUpModal';

const server = setupServer();
const seen: { key: string | null; body: Record<string, unknown> }[] = [];
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  useAuth.setState({ me: ADMIN, token: 'tok' });
  server.use(http.post('*/api/v1/admin/payouts', async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    seen.push({ key: request.headers.get('Idempotency-Key'), body });
    if (!body.totp_code) return HttpResponse.json({ detail: { code: 'step_up_required', message: '' } }, { status: 403 });
    if (body.totp_code !== '123456') return HttpResponse.json({ detail: { code: 'invalid_code', message: '' } }, { status: 403 });
    return HttpResponse.json({ id: 'p1' }, { status: 201 });
  }));
});
afterEach(() => { server.resetHandlers(); seen.length = 0; });
afterAll(() => server.close());

function Harness({ done }: { done: () => void }) {
  const act = useAct();
  return (
    <>
      <button onClick={() => act.mutate({ path: '/admin/payouts', body: { amount: '6000.00' }, money: true }, { onSuccess: done })}>Pay</button>
      {act.err && <p role="alert">{act.err}</p>}
      <StepUpModal act={act} />
    </>
  );
}

async function start() {
  const done = vi.fn();
  const user = userEvent.setup();
  renderApp(<Harness done={done} />);
  await user.click(screen.getByRole('button', { name: 'Pay' }));
  const dialog = await screen.findByRole('dialog');
  return { done, user, dialog };
}

async function typeCode(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, code: string) {
  await user.click(within(dialog).getAllByRole('textbox', { name: /Digit/ })[0]);
  await user.paste(code);
  await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
}

describe('StepUpModal', () => {
  it('asks for the code instead of showing an error, then repeats the same request with it', async () => {
    const { done, user, dialog } = await start();
    expect(screen.queryByRole('alert')).toBeNull();
    await typeCode(user, dialog, '123456');
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(seen).toHaveLength(2);
    expect(seen[1].key).toBe(seen[0].key);
    expect(seen[1].body).toEqual({ amount: '6000.00', totp_code: '123456' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the dialog open with the error after a wrong code, and clears what was typed', async () => {
    const { done, user, dialog } = await start();
    await typeCode(user, dialog, '000000');
    expect(await within(dialog).findByText('That code is not valid.')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(within(dialog).getAllByRole('textbox', { name: /Digit/ }).map((i) => (i as HTMLInputElement).value).join('')).toBe('');
    expect(done).not.toHaveBeenCalled();
    await typeCode(user, dialog, '123456');
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(new Set(seen.map((s) => s.key)).size).toBe(1);
  });

  it('cannot be cancelled while the code is on its way (the action may already be done)', async () => {
    let release!: () => void;
    server.use(http.post('*/api/v1/admin/payouts', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      seen.push({ key: request.headers.get('Idempotency-Key'), body });
      if (!body.totp_code) return HttpResponse.json({ detail: { code: 'step_up_required', message: '' } }, { status: 403 });
      await new Promise<void>((r) => { release = r; });
      return HttpResponse.json({ id: 'p1' }, { status: 201 });
    }));
    const { done, user, dialog } = await start();
    await typeCode(user, dialog, '123456');
    await waitFor(() => expect(seen).toHaveLength(2));
    expect((within(dialog).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    release();
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  });

  it('cancel sends nothing more', async () => {
    const { done, user, dialog } = await start();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen).toHaveLength(1);
    expect(done).not.toHaveBeenCalled();
  });
});
