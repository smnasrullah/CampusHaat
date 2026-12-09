import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backoff, createLiveSocket, jitter, MAX_BACKOFF_MS, PING_MS, PONG_TIMEOUT_MS, type DropInfo, type LiveEvent } from './socket';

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
let hidden = false;
async function start(refresh: () => Promise<string | null> = async () => 'new', random = () => 0.5) {
  const events: LiveEvent[] = [];
  const status: boolean[] = [];
  const drops: DropInfo[] = [];
  const socket = createLiveSocket({
    url: 'ws://x/api/v1/ws', getTicket: async () => `ticket-${++n}`, refresh, onEvent: (e) => events.push(e), onStatus: (c) => status.push(c),
    onDrop: (d) => drops.push(d), WebSocketImpl: FakeSocket as unknown as typeof WebSocket, random, hidden: () => hidden,
  });
  await vi.advanceTimersByTimeAsync(0);
  return { socket, events, status, drops };
}
const ready = () => { last().onopen!(); last().receive({ type: 'ready', online: [] }); };

beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; hidden = false; });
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

  it('spreads retries ±30 % so a restarted server is not hit by every tab at once, still capped', () => {
    expect(jitter(10_000, () => 0)).toBe(7000);
    expect(jitter(10_000, () => 0.5)).toBe(10_000);
    expect(jitter(10_000, () => 0.999)).toBeLessThanOrEqual(13_000);
    expect(jitter(MAX_BACKOFF_MS, () => 0.999)).toBe(MAX_BACKOFF_MS);
  });

  it('a server restart (1012) or a page-going-away close (1001): back within 1.5 s, whatever the attempt count', async () => {
    await start(undefined, () => 1);
    for (let i = 0; i < 6; i++) { last().onclose!({ code: 1006 }); await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS); }
    const before = FakeSocket.all.length;
    last().onclose!({ code: 1012 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(FakeSocket.all).toHaveLength(before + 1);
  });

  it('4401 again and again after a good refresh: gives up instead of looping', async () => {
    const refresh = vi.fn(async () => 'new');
    await start(refresh);
    for (let i = 0; i < 5; i++) {
      last().onclose!({ code: 4401 });
      await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS);
    }
    expect(FakeSocket.all).toHaveLength(3);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('a "ready" in between resets the 4401 count (a long session refreshes many times)', async () => {
    await start();
    for (let i = 0; i < 4; i++) {
      ready();
      last().onclose!({ code: 4401 });
      await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS);
    }
    expect(FakeSocket.all).toHaveLength(5);
  });

  it('back online or the tab shown again: a waiting retry runs now', async () => {
    const { socket } = await start();
    for (let i = 0; i < 5; i++) { last().onclose!({ code: 1006 }); await vi.advanceTimersByTimeAsync(MAX_BACKOFF_MS); }
    last().onclose!({ code: 1006 });
    const before = FakeSocket.all.length;
    socket.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all).toHaveLength(before + 1);
    socket.wake(); // already connecting: no second socket
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all).toHaveLength(before + 1);
  });

  it('no pong within 10 s of a ping in a visible tab: the socket is dropped and opened again', async () => {
    const { status, drops } = await start();
    ready();
    await vi.advanceTimersByTimeAsync(PING_MS + PONG_TIMEOUT_MS + 10);
    expect(status).toEqual([true, false]);
    expect(drops.at(-1)).toMatchObject({ code: 4000, hidden: false });
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('a hidden tab (timers throttled to a minute) never counts a late pong as a dead socket', async () => {
    const { status } = await start();
    ready();
    hidden = true;
    await vi.advanceTimersByTimeAsync((PING_MS + PONG_TIMEOUT_MS) * 4);
    expect(status).toEqual([true]);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('a pong in time keeps it', async () => {
    const { status } = await start();
    ready();
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(PING_MS + 100);
      last().receive({ type: 'pong' });
    }
    expect(status).toEqual([true]);
  });

  it('reports drops that were not asked for (code, attempt, how long it was up), never a clean close of ours', async () => {
    const { socket, drops } = await start();
    ready();
    await vi.advanceTimersByTimeAsync(5000);
    last().onclose!({ code: 1006 });
    expect(drops).toEqual([{ code: 1006, attempt: 0, connectedMs: 5000, hidden: false }]);
    await vi.advanceTimersByTimeAsync(1000);
    socket.close();
    expect(drops).toHaveLength(1);
  });

  it('passes the new event types on', async () => {
    const { events } = await start();
    last().receive({ type: 'receipt', conversation_id: 'c' });
    last().receive({ type: 'message_deleted', conversation_id: 'c', message_id: 'm', seq: 3 });
    expect(events.map((e) => e.type)).toEqual(['receipt', 'message_deleted']);
  });
});
