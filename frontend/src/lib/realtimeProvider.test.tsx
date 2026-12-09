// @vitest-environment jsdom
/** One live socket per tab, owned by RealtimeProvider: StrictMode's mount-unmount-mount leaves exactly one open, and
 *  signing out closes it. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useAuth, type Me } from '@/store/auth';
import { setupDom } from '@/test/setup';
import { RealtimeProvider } from './realtime';

setupDom();
const server = setupServer(
  http.post('*/api/v1/ws/ticket', () => HttpResponse.json({ ticket: 't' })),
  http.get('*/api/v1/conversations/unread', () => HttpResponse.json({ messages: 0, conversations: 0, requests: 0 })),
  http.get('*/api/v1/notifications/unread-count', () => HttpResponse.json({ count: 0 })),
);
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => { vi.unstubAllGlobals(); server.resetHandlers(); });
afterAll(() => server.close());

const sockets: { closed: boolean }[] = [];
class Counting {
  readyState = 1;
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onclose: ((c: { code: number }) => void) | null = null;
  constructor() { sockets.push(this); }
  send() {}
  close() { this.closed = true; }
}

describe('RealtimeProvider', () => {
  it('opens one socket under StrictMode and closes it on sign-out', async () => {
    vi.stubGlobal('WebSocket', Counting);
    useAuth.setState({ me: { id: 'u1' } as Me, token: 'tok', ready: true });
    render(
      <StrictMode>
        <MemoryRouter>
          <QueryClientProvider client={new QueryClient()}><RealtimeProvider><p>app</p></RealtimeProvider></QueryClientProvider>
        </MemoryRouter>
      </StrictMode>,
    );
    await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(sockets.filter((s) => !s.closed)).toHaveLength(1);
    act(() => useAuth.setState({ me: null, token: null }));
    expect(sockets.filter((s) => !s.closed)).toHaveLength(0);
  });
});
