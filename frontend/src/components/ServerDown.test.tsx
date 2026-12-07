// @vitest-environment jsdom
/** "Cannot reach the server": shown only when the server itself is gone, never for one failing request; Retry recovers. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, refreshSession } from '@/lib/api';
import { serverStatus } from '@/lib/serverStatus';
import { bootstrapSession } from '@/lib/session';
import { useAuth, type Me } from '@/store/auth';
import { renderApp, setupDom } from '@/test/setup';
import { ServerDown } from './ServerDown';

const gone = () => new HttpResponse(null, { status: 502 }); // what Vite / nginx answer for an API that is not there
const down = () => [http.get('*/api/v1/*', gone), http.post('*/api/v1/*', gone)];
const up = () => [
  http.get('*/api/v1/public/config', () => HttpResponse.json({})),
  http.post('*/api/v1/auth/refresh', () => new HttpResponse(null, { status: 204 })),
];
const server = setupServer(...up());
const title = () => screen.queryByRole('heading', { name: 'Cannot reach the server' });

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => { serverStatus.reset(0); useAuth.setState({ me: null, token: null, ready: false }); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('the unreachable-server screen', () => {
  it('appears when the server is gone, and Try again removes it once it is back', async () => {
    const user = userEvent.setup();
    server.use(...down());
    renderApp(<ServerDown />);
    expect(title()).toBeNull();
    await api.get('/categories').catch(() => {});
    expect(await screen.findByRole('heading', { name: 'Cannot reach the server' })).toBeTruthy();
    expect(screen.getByText('What to check')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Still no answer.')).toBeTruthy();

    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(title()).toBeNull());
  });

  it('stays away when one request fails but the server answers', async () => {
    server.use(http.get('*/api/v1/listings', gone));
    renderApp(<ServerDown />);
    await api.get('/listings').catch(() => {});
    await serverStatus.settled();
    expect(title()).toBeNull();
  });

  it('stays away for an error the API itself sent', async () => {
    server.use(http.get('*/api/v1/categories', () => HttpResponse.json({ detail: { code: 'captcha_unavailable' } }, { status: 503 })));
    renderApp(<ServerDown />);
    await api.get('/categories').catch(() => {});
    await serverStatus.settled();
    expect(title()).toBeNull();
  });
});

describe('the session while the server is gone', () => {
  it('is not thrown away by a refresh nobody answered', async () => {
    useAuth.setState({ me: { id: 'u1' } as Me, token: 't', ready: true });
    server.use(...down());
    await refreshSession();
    expect(useAuth.getState().me).not.toBeNull();
  });

  it('is restored by Retry: a page opened during the outage does not jump to the login page', async () => {
    const user = userEvent.setup();
    server.use(...down());
    renderApp(<ServerDown />);
    await bootstrapSession();
    expect(useAuth.getState().ready).toBe(false); // RequireAuth keeps waiting instead of redirecting

    server.resetHandlers();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(useAuth.getState().ready).toBe(true));
  });
});
