import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendMessage, flatten, type MessagePages } from './chatCache';
import { backoff, createLiveSocket, MAX_BACKOFF_MS, PING_MS, type ChatMessage, type LiveEvent } from './socket';

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 1;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: ((c: { code: number }) => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.onclose?.({ code: 1000 }); }
  receive(e: object) { this.onmessage?.({ data: JSON.stringify(e) }); }
}
const last = () => FakeSocket.all[FakeSocket.all.length - 1];

function start(refresh: () => Promise<string | null> = async () => 'new') {
  const events: LiveEvent[] = [];
  const status: boolean[] = [];
  const socket = createLiveSocket({
    url: 'ws://x/api/v1/ws', getToken: () => 'tok', refresh, onEvent: (e) => events.push(e), onStatus: (c) => status.push(c),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
  });
  return { socket, events, status };
}

beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; });
afterEach(() => vi.useRealTimers());

describe('live socket', () => {
  it('sends the token as the first frame, never in the URL, then pings', () => {
    const { status, socket } = start();
    expect(last().url).not.toContain('tok');
    last().onopen!();
    expect(last().sent).toEqual([{ type: 'auth', token: 'tok' }]);
    last().receive({ type: 'ready', online: [] });
    expect(status).toEqual([true]);
    vi.advanceTimersByTime(PING_MS);
    expect(last().sent.at(-1)).toEqual({ type: 'ping' });
    socket.typing('c1');
    expect(last().sent.at(-1)).toEqual({ type: 'typing', conversation_id: 'c1' });
    socket.close();
    vi.advanceTimersByTime(MAX_BACKOFF_MS * 3);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('reconnects with growing delays', () => {
    start();
    last().onclose!({ code: 1006 });
    vi.advanceTimersByTime(999);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    last().onclose!({ code: 1006 });
    vi.advanceTimersByTime(1999);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
    expect([backoff(0), backoff(3), backoff(20)]).toEqual([1000, 8000, MAX_BACKOFF_MS]);
  });

  it('refreshes the login on 4401 and stops when that fails or on 4403', async () => {
    const refresh = vi.fn().mockResolvedValueOnce('new').mockResolvedValueOnce(null);
    start(refresh);
    last().onclose!({ code: 4401 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);
    last().onclose!({ code: 4401 });
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS);
    expect(FakeSocket.all).toHaveLength(2);
    expect(refresh).toHaveBeenCalledTimes(2);

    FakeSocket.all = [];
    start();
    last().onclose!({ code: 4403 });
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('waits the longest after "too many"', () => {
    start();
    last().onclose!({ code: 4429 });
    vi.advanceTimersByTime(MAX_BACKOFF_MS - 1);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
  });
});

describe('message cache', () => {
  const m = (id: string) => ({ id } as ChatMessage);
  const data: MessagePages = { pages: [{ items: [m('c'), m('d')], more: true }, { items: [m('a'), m('b')], more: false }], pageParams: [null, 'c'] };
  it('shows oldest first and appends live messages once', () => {
    expect(flatten(data).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    const next = appendMessage(data, m('e'))!;
    expect(flatten(next).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(appendMessage(next, m('e'))).toBe(next);
    expect(appendMessage(next, m('a'))).toBe(next);
    expect(appendMessage(undefined, m('e'))).toBeUndefined();
  });
});
