// @vitest-environment jsdom
/** The connection line speaks only for the browser and the HTTP API. The live socket is never part of it: a socket that
 *  cannot connect while pages still load is not "no connection" (Phase 24: the hosted socket never opened and the line
 *  said "Reconnecting…" all day). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { api } from '@/lib/api';
import { RealtimeProvider } from '@/lib/realtime';
import { useAuth, type Me } from '@/store/auth';
import { BACK_SHOWN_MS, HIDE_AFTER_MS } from '@/lib/connection';
import { serverStatus, WAKE_GRACE_MS, WAKING_AFTER_MS } from '@/lib/serverStatus';
import { setupDom } from '@/test/setup';
import { ConnectionBanner } from './ConnectionBanner';

setupDom();
let reachable = true;
const server = setupServer(
  http.get('*/api/v1/public/config', () => (reachable ? HttpResponse.json({}) : HttpResponse.error())),
  http.get('*/api/v1/categories', () => (reachable ? HttpResponse.json([]) : HttpResponse.error())),
);
let online = true;
const go = (on: boolean) => act(() => { online = on; dispatchEvent(new Event(on ? 'online' : 'offline')); });
const line = () => document.querySelector('[data-connection]')?.getAttribute('data-connection') ?? 'none';
const realTick = ((t) => () => new Promise<void>((r) => t(r, 0)))(globalThis.setTimeout); // taken before the fake timers
/** Fake time in small steps, letting the (real) mocked network answer between them, as it would in a browser. */
const wait = (ms: number) => act(async () => {
  for (let done = 0; done < ms; done += 250) {
    await vi.advanceTimersByTimeAsync(Math.min(250, ms - done));
    await realTick();
  }
});
const show = () => render(<QueryClientProvider client={new QueryClient()}><ConnectionBanner /></QueryClientProvider>);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  online = true;
  reachable = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  serverStatus.reset();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); server.resetHandlers(); });

describe('the connection line', () => {
  it('shows nothing while all is well', () => {
    show();
    expect(line()).toBe('none');
  });

  it('offline: says messages will wait; back: "Back online", which goes away by itself', async () => {
    show();
    go(false);
    expect(screen.getByText('You are offline. Messages will send when you are back.')).toBeTruthy();
    go(true);
    await wait(HIDE_AFTER_MS + 10);
    expect(line()).toBe('back');
    expect(screen.getByText('Back online')).toBeTruthy();
    await wait(BACK_SHOWN_MS + 10);
    expect(line()).toBe('none');
  });

  it('does not flicker when the browser flaps offline/online within a second', async () => {
    show();
    go(false);
    go(true);
    await wait(HIDE_AFTER_MS / 2);
    expect(line()).toBe('offline');
    go(false);
    await wait(HIDE_AFTER_MS + 10);
    expect(line()).toBe('offline');
  });

  it('a server that does not answer: nothing for 8 s, then "waking up", the full screen only after the grace period', async () => {
    show();
    reachable = false;
    await api.get('/categories').catch(() => {});
    await wait(WAKING_AFTER_MS - 2000);
    expect(line()).toBe('none');
    await wait(WAKING_AFTER_MS);
    expect(line()).toBe('waking');
    expect(screen.getByText('The server is waking up. This can take up to a minute…')).toBeTruthy();
    expect(serverStatus.isDown()).toBe(false);
    await wait(WAKE_GRACE_MS);
    expect(serverStatus.isDown()).toBe(true);
  });

  it('signed in, the socket fails on every try for a minute while HTTP answers: no line at all (Phase 24 regression)', async () => {
    let tries = 0;
    class Refused { // what the browser reports for a socket the host cannot upgrade (Vercel rewrite → 404)
      readyState = 0;
      onopen: (() => void) | null = null;
      onmessage: (() => void) | null = null;
      onclose: ((c: { code: number }) => void) | null = null;
      constructor() { tries += 1; setTimeout(() => this.onclose?.({ code: 1006 }), 50); }
      send() {}
      close() {}
    }
    vi.stubGlobal('WebSocket', Refused);
    server.use(
      http.post('*/api/v1/ws/ticket', () => HttpResponse.json({ ticket: 't' })),
      http.get('*/api/v1/conversations/unread', () => HttpResponse.json({ messages: 0, conversations: 0, requests: 0 })),
    );
    useAuth.setState({ me: { id: 'u1' } as Me, token: 'tok', ready: true });
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <RealtimeProvider><ConnectionBanner /></RealtimeProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    await wait(60_000);
    expect(tries).toBeGreaterThan(2);
    expect(line()).toBe('none');
    act(() => useAuth.setState({ me: null, token: null }));
    vi.unstubAllGlobals();
  });

  it('a server that wakes up: the line says "Back online" and goes away', async () => {
    show();
    reachable = false;
    await api.get('/categories').catch(() => {});
    await wait(WAKING_AFTER_MS + 6000);
    expect(line()).toBe('waking');
    reachable = true;
    await wait(6000 + HIDE_AFTER_MS);
    expect(line()).toBe('back');
    await wait(BACK_SHOWN_MS + 10);
    expect(line()).toBe('none');
  });
});
