// @vitest-environment jsdom
/** A fresh admin sign-in starts the idle clock again: an old time left in this browser never signs it straight out. */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { idleState } from '@/features/admin/idle';
import { useAuth } from '@/store/auth';
import { serverStatus } from './serverStatus';
import { bootstrapSession, completeLogin } from './session';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

const me = (account_type: string) => http.get('*/api/v1/me', () => HttpResponse.json({ id: 'a1', account_type }));

describe('bootstrapSession', () => {
  it('a server still waking up on the first load: asks again once it answers, so the user stays signed in', async () => {
    serverStatus.reset(1);
    useAuth.setState({ me: null, token: null, ready: false });
    let awake = false; // nothing answers until the first ping has been tried; from then on the server is up
    server.use(
      http.post('*/api/v1/auth/refresh', () => (awake ? HttpResponse.json({ access_token: 'tok' }) : HttpResponse.error())),
      http.get('*/api/v1/public/config', () => {
        const answer = awake ? HttpResponse.json({}) : HttpResponse.error();
        awake = true;
        return answer;
      }),
      me('user'),
    );
    await bootstrapSession();
    expect(useAuth.getState().me?.id).toBe('a1');
    expect(useAuth.getState().ready).toBe(true);
  });
});

describe('completeLogin', () => {
  it('resets the idle clock for an admin', async () => {
    localStorage.setItem('ch-admin-active', String(Date.now() - 60 * 60_000));
    server.use(me('admin'));
    await completeLogin('tok');
    expect(idleState(Date.now())).toBe('active');
  });

  it('leaves it alone for other accounts', async () => {
    server.use(me('user'));
    await completeLogin('tok');
    expect(localStorage.getItem('ch-admin-active')).toBeNull();
  });
});
