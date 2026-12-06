import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backoff, createLiveSocket, MAX_BACKOFF_MS, PING_MS, type LiveEvent } from './socket';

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

let n = 0;
async function start(refresh: () => Promise<string | null> = async () => 'new') {
  const events: LiveEvent[] = [];
  const status: boolean[] = [];
  const socket = createLiveSocket({
    url: 'ws://x/api/v1/ws', getTicket: async () => `ticket-${++n}`, refresh, onEvent: (e) => events.push(e), onStatus: (c) => status.push(c),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
  });
  await vi.advanceTimersByTimeAsync(0);
  return { socket, events, status };
}

beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; });
afterEach(() => vi.useRealTimers());

describe('live socket', () => {
  it('sends a ticket as the first frame, never in the URL, then pings', async () => {
    const { status, socket } = await start();
    expect(last().url).not.toContain('ticket');
    last().onopen!();
    expect(last().sent).toEqual([{ type: 'auth', ticket: expect.stringMatching(/^ticket-/) }]);
    last().receive({ type: 'ready', online: [] });
    expect(status).toEqual([true]);
    vi.advanceTimersByTime(PING_MS);
    expect(last().sent.at(-1)).toEqual({ type: 'ping' });
    socket.typing('c1');
    expect(last().sent.at(-1)).toEqual({ type: 'typing', conversation_id: 'c1' });
    socket.delivered('c1', 7);
    expect(last().sent.at(-1)).toEqual({ type: 'delivered', conversation_id: 'c1', seq: 7 });
    socket.close();
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 3);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('asks for a new ticket on every connection', async () => {
    await start();
    last().onopen!();
    const first = last().sent[0];
    last().onclose!({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1000);
    last().onopen!();
    expect(last().sent[0]).not.toEqual(first);
  });

  it('tries again later when no ticket can be had', async () => {
    const tickets = [null, 'ok'];
    createLiveSocket({ url: 'ws://x', getTicket: async () => tickets.shift() ?? null, refresh: async () => 'x', onEvent: () => {}, WebSocketImpl: FakeSocket as unknown as typeof WebSocket });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('reconnects with growing delays', async () => {
    await start();
    last().onclose!({ code: 1006 });
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(2);
    last().onclose!({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakeSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(3);
    expect([backoff(0), backoff(3), backoff(20)]).toEqual([1000, 8000, MAX_BACKOFF_MS]);
  });

  it('refreshes the login on 4401 and stops when that fails or on 4403', async () => {
    const refresh = vi.fn().mockResolvedValueOnce('new').mockResolvedValueOnce(null);
    await start(refresh);
    last().onclose!({ code: 4401 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);
    last().onclose!({ code: 4401 });
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS);
    expect(FakeSocket.all).toHaveLength(2);
    expect(refresh).toHaveBeenCalledTimes(2);

    FakeSocket.all = [];
    await start();
    last().onclose!({ code: 4403 });
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('waits the longest after "too many"', async () => {
    await start();
    last().onclose!({ code: 4429 });
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS - 1);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('passes the new event types on', async () => {
    const { events } = await start();
    last().receive({ type: 'receipt', conversation_id: 'c' });
    last().receive({ type: 'message_deleted', conversation_id: 'c', message_id: 'm', seq: 3 });
    expect(events.map((e) => e.type)).toEqual(['receipt', 'message_deleted']);
  });
});
