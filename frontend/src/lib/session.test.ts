// @vitest-environment jsdom
/** A fresh admin sign-in starts the idle clock again: an old time left in this browser never signs it straight out. */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { idleState } from '@/features/admin/idle';
import { completeLogin } from './session';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

const me = (account_type: string) => http.get('*/api/v1/me', () => HttpResponse.json({ id: 'a1', account_type }));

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
