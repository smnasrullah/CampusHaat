/** Courier taps on a weak network: kept on the device, sent in order, never lost, never sent as someone else. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { courierQueue, type QueueApi } from './courierQueue';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; },
});

const offline = () => Promise.reject(new Error('Network Error'));
const refused = (status: number, code: string) => () => Promise.reject({ response: { status, data: { detail: { code } } } });
function server(over: Partial<QueueApi> = {}) {
  const sent: string[] = [];
  const api: QueueApi = { send: async (t) => { sent.push(`${t.orderId}:${t.step}`); }, order: async () => ({ status: 'courier_assigned', courier_id: 'me' }), ...over };
  return { api, sent };
}
beforeEach(() => { store.clear(); courierQueue.reset(); });

describe('the courier queue', () => {
  it('keeps taps while there is no network and sends them in order later', async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'picked-up' });
    courierQueue.add('me', { orderId: 'o1', step: 'out-for-delivery' });
    await courierQueue.flush('me', server({ send: offline }).api);
    expect(courierQueue.pending('me').map((t) => t.step)).toEqual(['picked-up', 'out-for-delivery']);
    courierQueue.reset(); // the app was closed and opened again
    expect(courierQueue.pending('me')).toHaveLength(2);
    const good = server();
    await courierQueue.flush('me', good.api);
    expect(good.sent).toEqual(['o1:picked-up', 'o1:out-for-delivery']);
    expect(courierQueue.pending('me')).toEqual([]);
  });

  it('a tap made twice is kept once', () => {
    courierQueue.add('me', { orderId: 'o1', step: 'delivered', code: '1111' });
    courierQueue.add('me', { orderId: 'o1', step: 'delivered', code: '2222' });
    expect(courierQueue.pending('me').map((t) => t.code)).toEqual(['2222']);
  });

  it("never sends one account's taps as another", async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'picked-up' });
    const other = server();
    await courierQueue.flush('someone-else', other.api);
    expect(other.sent).toEqual([]);
    expect(courierQueue.pending('me')).toHaveLength(1);
  });

  it('counts a step whose answer was lost as done', async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'picked-up' });
    await courierQueue.flush('me', server({ send: refused(400, 'invalid_transition'), order: async () => ({ status: 'out_for_delivery', courier_id: 'me' }) }).api);
    expect(courierQueue.pending('me')).toEqual([]);
    expect(courierQueue.conflicts('me')).toEqual([]);
  });

  it('says so when the order was cancelled meanwhile, and drops the later steps of that order only', async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'picked-up' });
    courierQueue.add('me', { orderId: 'o1', step: 'out-for-delivery' });
    courierQueue.add('me', { orderId: 'o2', step: 'picked-up' });
    const sent: string[] = [];
    await courierQueue.flush('me', server({
      send: async (t) => { if (t.orderId === 'o1') await refused(400, 'invalid_transition')(); sent.push(t.orderId); },
      order: async () => ({ status: 'cancelled', courier_id: 'me' }),
    }).api);
    expect(sent).toEqual(['o2']);
    expect(courierQueue.pending('me')).toEqual([]);
    expect(courierQueue.conflicts('me')).toEqual([{ orderId: 'o1', step: 'picked-up', code: 'order_changed' }]);
    courierQueue.dismiss('me', 'o1');
    expect(courierQueue.conflicts('me')).toEqual([]);
  });

  it('an order that is no longer mine is a conflict, not a retry for ever', async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'picked-up' });
    await courierQueue.flush('me', server({ send: refused(403, 'not_assigned_courier'), order: refused(403, 'not_order_participant') }).api);
    expect(courierQueue.pending('me')).toEqual([]);
    expect(courierQueue.conflicts('me')[0].code).toBe('order_changed');
  });

  it('a wrong code comes back as exactly that', async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'delivered', code: '0000' });
    await courierQueue.flush('me', server({ send: refused(400, 'wrong_handoff_code'), order: async () => ({ status: 'out_for_delivery', courier_id: 'me' }) }).api);
    expect(courierQueue.conflicts('me')).toEqual([{ orderId: 'o1', step: 'delivered', code: 'wrong_handoff_code' }]);
    courierQueue.add('me', { orderId: 'o1', step: 'delivered', code: '1234' });
    expect(courierQueue.conflicts('me')).toEqual([]); // trying again clears the message
  });

  it('keeps a tap when the server is down, rate limiting or the session ran out', async () => {
    courierQueue.add('me', { orderId: 'o1', step: 'picked-up' });
    for (const answer of [refused(500, 'x'), refused(429, 'rate_limited'), refused(401, 'not_authenticated')]) await courierQueue.flush('me', server({ send: answer }).api);
    expect(courierQueue.pending('me')).toHaveLength(1);
  });

  it('sign-out forgets every queued tap', () => {
    courierQueue.add('me', { orderId: 'o1', step: 'delivered', code: '1234' });
    courierQueue.clearAll();
    expect(courierQueue.pending('me')).toEqual([]);
    expect([...store.keys()]).toEqual([]);
  });
});
