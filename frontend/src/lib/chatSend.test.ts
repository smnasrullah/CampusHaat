// @vitest-environment jsdom
/** The outbox sends in order, each message once, waits while offline, and retries a network failure with backoff. */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox } from './chatCache';

const post = vi.fn();
vi.mock('./api', () => ({
  api: { post: (...a: unknown[]) => post(...a) },
  errorCode: (e: { response?: { data?: { detail?: { code?: string } } } }) => e.response?.data?.detail?.code ?? 'network',
}));
const { flushOutbox, newOutboxItem, retryNow, sendMessage, stopOutbox } = await import('./chatSend');

const qc = new QueryClient();
const net = () => Object.assign(new Error('Network Error'), { isAxiosError: true });
const refused = (code: string) => Object.assign(new Error(code), { isAxiosError: true, response: { status: 403, data: { detail: { code } } } });
const ok = (url: string, body: { client_msg_id: string; body: string }) => ({ data: { id: body.client_msg_id, conversation_id: 'c1', seq: 1, body: body.body, client_msg_id: body.client_msg_id } });
const bodies = () => post.mock.calls.map((c) => (c[1] as { body: string }).body);
let online = true;
const item = (body: string, conversationId = 'c1', at = 0) => ({ ...newOutboxItem({ conversationId, body }), createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, at)).toISOString() });

beforeEach(() => {
  post.mockReset();
  post.mockImplementation(async (url: string, body: { client_msg_id: string; body: string }) => ok(url, body));
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});
afterEach(() => { stopOutbox(); outbox.clear(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the outbox', () => {
  it('while offline nothing is tried; back online, each message goes once, oldest first', async () => {
    online = false;
    await sendMessage(qc, item('one', 'c1', 1));
    await sendMessage(qc, item('two', 'c1', 2));
    expect(post).not.toHaveBeenCalled();
    expect(outbox.get().map((i) => i.state)).toEqual(['queued', 'queued']);
    online = true;
    await Promise.all([flushOutbox(qc), flushOutbox(qc), flushOutbox(qc)]); // the online event, the socket's ready, a tap
    expect(bodies()).toEqual(['one', 'two']);
    expect(outbox.get()).toEqual([]);
  });

  it('a network failure holds back the later messages of that chat (never out of order), not those of other chats', async () => {
    post.mockImplementation(async (url: string, body: { client_msg_id: string; body: string }) => { if (body.body === 'one') throw net(); return ok(url, body); });
    online = false;
    await sendMessage(qc, item('one', 'c1', 1));
    await sendMessage(qc, item('two', 'c1', 2));
    await sendMessage(qc, item('other', 'c2', 3));
    online = true;
    await flushOutbox(qc);
    expect(bodies()).toEqual(['one', 'other']);
    expect(outbox.get().map((i) => [i.body, i.state])).toEqual([['one', 'failed'], ['two', 'queued']]);
  });

  it('retries a network failure by itself after a backoff, with the same client id', async () => {
    vi.useFakeTimers();
    let fails = 1;
    post.mockImplementation(async (url: string, body: { client_msg_id: string; body: string }) => { if (fails-- > 0) throw net(); return ok(url, body); });
    const it1 = item('one');
    await sendMessage(qc, it1);
    expect(outbox.get()[0].state).toBe('failed');
    await vi.advanceTimersByTimeAsync(1100);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.map((c) => (c[1] as { client_msg_id: string }).client_msg_id)).toEqual([it1.clientMsgId, it1.clientMsgId]);
    expect(outbox.get()).toEqual([]);
  });

  it('a refusal is not retried and does not hold back the next message', async () => {
    vi.useFakeTimers();
    post.mockImplementation(async (url: string, body: { client_msg_id: string; body: string }) => { if (body.body === 'one') throw refused('chat_blocked'); return ok(url, body); });
    online = false;
    await sendMessage(qc, item('one', 'c1', 1));
    await sendMessage(qc, item('two', 'c1', 2));
    online = true;
    await flushOutbox(qc);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies()).toEqual(['one', 'two']);
    expect(outbox.get()).toMatchObject([{ body: 'one', state: 'failed', retryable: false, error: 'chat_blocked' }]);
  });

  it('"Retry" sends a failed message again at once', async () => {
    post.mockImplementationOnce(async () => { throw net(); });
    const it1 = item('one');
    await sendMessage(qc, it1);
    expect(outbox.get()[0].state).toBe('failed');
    await retryNow(qc, it1.clientMsgId);
    expect(post).toHaveBeenCalledTimes(2);
    expect(outbox.get()).toEqual([]);
  });

  it('signing out stops the pending retry', async () => {
    vi.useFakeTimers();
    post.mockImplementation(async () => { throw net(); });
    await sendMessage(qc, item('one'));
    stopOutbox();
    outbox.clear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
