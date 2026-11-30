// @vitest-environment jsdom
/** The way-of-verifying chooser, the methods query and the "email me a code" step. */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { StrictMode, useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n';
import { api, type VerificationMethodInfo } from '@/lib/api';
import { renderApp, setupDom } from '@/test/setup';
import { EmailCodeStep, MethodCards, useVerificationMethods } from './verification';

const server = setupServer();
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); vi.useRealTimers(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const TOTP: VerificationMethodInfo = { key: 'totp', enabled: true };
const EMAIL_OFF: VerificationMethodInfo = { key: 'email_otp', enabled: false };
const EMAIL_ON: VerificationMethodInfo = { key: 'email_otp', enabled: true };

function Cards({ methods, available, onPick }: { methods: VerificationMethodInfo[]; available: string[]; onPick?: (k: string) => void }) {
  const [value, setValue] = useState('totp');
  return <MethodCards methods={methods} available={available} value={value} onChange={(k) => { onPick?.(k); setValue(k); }} />;
}

describe('MethodCards', () => {
  it('shows only enabled methods as selectable and email as coming soon when disabled', async () => {
    const picked = vi.fn();
    const user = userEvent.setup();
    renderApp(<Cards methods={[TOTP, EMAIL_OFF]} available={['totp']} onPick={picked} />);
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios).toHaveLength(2);
    const totp = screen.getByRole('radio', { name: /Authenticator app/ }) as HTMLInputElement;
    expect(totp.disabled).toBe(false);
    expect(totp.checked).toBe(true);
    const email = screen.getByRole('radio', { name: /Gmail code/ }) as HTMLInputElement;
    expect(email.disabled).toBe(true);
    expect(email.closest('[aria-disabled="true"]')).toBeTruthy();
    expect(screen.getByText('Coming soon')).toBeTruthy();
    await user.click(email.closest('label')!);
    expect(picked).not.toHaveBeenCalled();
    expect(totp.checked).toBe(true);
  });

  it('lets the person pick an enabled method with the mouse or the keyboard', async () => {
    const picked = vi.fn();
    const user = userEvent.setup();
    renderApp(<Cards methods={[TOTP, EMAIL_ON]} available={['totp', 'email_otp']} onPick={picked} />);
    expect(screen.queryByText('Coming soon')).toBeNull();
    await user.click(screen.getByText('Gmail code'));
    expect(picked).toHaveBeenLastCalledWith('email_otp');
    await user.click(screen.getByText('Authenticator app'));
    expect(picked).toHaveBeenLastCalledWith('totp');
    await user.keyboard('{ArrowDown}');
    expect(picked).toHaveBeenLastCalledWith('email_otp');
  });

  it('hides a method the server does not list', () => {
    renderApp(<Cards methods={[TOTP]} available={['totp']} />);
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(screen.queryByText('Gmail code')).toBeNull();
    expect(screen.queryByText('Coming soon')).toBeNull();
  });

  it('hides an enabled method the server does not allow here, and keys it does not know', () => {
    renderApp(<Cards methods={[TOTP, EMAIL_ON, { key: 'sms', enabled: true }]} available={['totp']} />);
    expect(screen.getAllByRole('radio')).toHaveLength(1);
  });

  it('says plainly that the phone number is never verified by SMS, in English and Bangla', async () => {
    renderApp(<Cards methods={[TOTP]} available={['totp']} />);
    expect(screen.getByText(/never verified by SMS/i)).toBeTruthy();
    await act(() => setLanguage('bn'));
    try {
      expect(screen.getByText(/এসএমএস/)).toBeTruthy();
    } finally {
      await act(() => setLanguage('en'));
    }
  });
});

describe('useVerificationMethods', () => {
  function Probe() {
    const q = useVerificationMethods();
    return <p>{q.isSuccess ? q.data.map((m) => `${m.key}:${m.enabled}`).join(',') : 'loading'}</p>;
  }
  it('reads GET /auth/methods and returns the list', async () => {
    server.use(http.get('*/api/v1/auth/methods', () => HttpResponse.json({ methods: [TOTP, EMAIL_OFF] })));
    renderApp(<Probe />);
    expect(await screen.findByText('totp:true,email_otp:false')).toBeTruthy();
  });
});

describe('EmailCodeStep', () => {
  const sent = (resend_after = 60) => ({ data: { resend_after } }) as AxiosResponse;
  const tooMany = (code: string, retryAfter?: string) => new AxiosError('429', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 429, statusText: '', headers: retryAfter ? { 'retry-after': retryAfter } : {}, config: {} as never, data: { detail: { code } },
  } as AxiosResponse);

  it('does not send by itself, even under StrictMode, and sends once per click', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(sent());
    const user = userEvent.setup();
    renderApp(<StrictMode><EmailCodeStep sendPath="/auth/register/email-code" sendBody={{ token: 'x' }} onCode={() => {}} /></StrictMode>);
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/auth/register/email-code', { token: 'x' });
    expect(await screen.findAllByRole('textbox')).toHaveLength(6);
  });

  it('counts the cooldown down from resend_after and then allows a resend', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const post = vi.spyOn(api, 'post').mockResolvedValue(sent(3));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(<EmailCodeStep sendPath="/x" onCode={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    const resend = await screen.findByRole('button', { name: /New code in 3 s/ });
    expect((resend as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.getByRole('button', { name: /New code in 1 s/ })).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(1500); });
    const again = screen.getByRole('button', { name: 'Send a new code' }) as HTMLButtonElement;
    expect(again.disabled).toBe(false);
    await user.click(again);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('reports the code as it is typed', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(sent());
    const onCode = vi.fn();
    const user = userEvent.setup();
    renderApp(<EmailCodeStep sendPath="/x" onCode={onCode} />);
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.click((await screen.findAllByRole('textbox'))[0]);
    await user.paste('654321');
    expect(onCode).toHaveBeenLastCalledWith('654321');
  });

  it('shows the translated error and honours Retry-After on a 429', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(tooMany('otp_cooldown', '42'));
    const user = userEvent.setup();
    renderApp(<EmailCodeStep sendPath="/x" onCode={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Please wait a moment before asking for another code.'));
    const wait = screen.getByRole('button', { name: /New code in 4[12] s/ });
    expect(wait.hasAttribute('disabled')).toBe(true);
  });

  it('maps otp_send_limit to its message and lets the person try again', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(tooMany('otp_send_limit'));
    const user = userEvent.setup();
    renderApp(<EmailCodeStep sendPath="/x" onCode={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Too many codes were sent. Try again in an hour.'));
    expect((screen.getByRole('button', { name: 'Send code' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows a verify error passed in by the page next to the boxes', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(sent());
    const user = userEvent.setup();
    renderApp(<EmailCodeStep sendPath="/x" onCode={() => {}} error="That code is not valid." />);
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That code is not valid.');
  });
});
