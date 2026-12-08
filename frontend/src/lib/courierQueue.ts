/**
 * A courier's delivery steps, kept on the device until the server has them.
 *
 * Every tap goes through here, online or not: it is written down first, then sent in the order tapped. Stored per account:
 * the order id, the step, and what was typed for the handoff (never an address, a name or a note). Sign-out forgets it.
 * The server records its own time, not the tap's.
 */
import { forgetCourierTaps, QUEUE_PREFIX } from './courierQueueKeys';

export type CourierStep = 'picked-up' | 'out-for-delivery' | 'delivered';
export interface Tap { orderId: string; step: CourierStep; code?: string; reason?: string }
export interface Conflict { orderId: string; step: CourierStep; code: string }
export interface QueueApi {
  send: (tap: Tap) => Promise<unknown>;
  order: (id: string) => Promise<{ status: string; courier_id: string | null }>;
}

/** How far along an order is; a step whose rank is already reached has happened. */
export const STATUS_RANK: Record<string, number> = { courier_assigned: 0, picked_up_by_courier: 1, out_for_delivery: 2, delivered: 3, completed: 3, disputed: 3, refunded: 3 };
export const STEP_RANK: Record<CourierStep, number> = { 'picked-up': 1, 'out-for-delivery': 2, delivered: 3 };
const SAID_AS_IS = new Set(['wrong_handoff_code', 'handoff_code_locked']);
const NONE: never[] = [];

const taps = new Map<string, Tap[]>();
const refusals = new Map<string, Conflict[]>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

function load(userId: string): Tap[] {
  let list = taps.get(userId);
  if (!list) {
    try {
      list = JSON.parse(localStorage.getItem(QUEUE_PREFIX + userId) ?? '[]') as Tap[];
    } catch {
      list = NONE;
    }
    taps.set(userId, list);
  }
  return list;
}

function save(userId: string, list: Tap[]) {
  taps.set(userId, list);
  try {
    if (list.length) localStorage.setItem(QUEUE_PREFIX + userId, JSON.stringify(list));
    else localStorage.removeItem(QUEUE_PREFIX + userId);
  } catch {
    /* private mode or full: the tap still lives while the page does */
  }
  changed();
}

const same = (a: Tap, b: Tap) => a.orderId === b.orderId && a.step === b.step;
const without = (userId: string, tap: Tap) => save(userId, load(userId).filter((x) => x !== tap));

const answer = (e: unknown) => (e as { response?: { status: number; data?: { detail?: { code?: string } } } }).response;
/** No answer, a server in trouble, "slow down" or an expired session: the tap waits. */
const mayPass = (status: number | undefined, code: string | undefined) => !status || status >= 500 || status === 401 || (status === 429 && code !== 'handoff_code_locked');

function conflict(userId: string, tap: Tap, code: string) {
  refusals.set(userId, [...(refusals.get(userId) ?? []).filter((c) => c.orderId !== tap.orderId), { orderId: tap.orderId, step: tap.step, code }]);
  save(userId, load(userId).filter((x) => x.orderId !== tap.orderId)); // the steps after it cannot happen either
}

/** One tap. True: it is off the queue (sent, already done, or refused). False: try again later. */
async function deliver(userId: string, tap: Tap, api: QueueApi): Promise<boolean> {
  try {
    await api.send(tap);
    without(userId, tap);
    return true;
  } catch (e) {
    const res = answer(e);
    const code = res?.data?.detail?.code;
    if (mayPass(res?.status, code)) return false;
    // refused: did it happen already (the answer was lost), or did the order move on without me?
    try {
      const now = await api.order(tap.orderId);
      if (now.courier_id === userId && (STATUS_RANK[now.status] ?? -1) >= STEP_RANK[tap.step]) without(userId, tap);
      else conflict(userId, tap, code && SAID_AS_IS.has(code) ? code : 'order_changed');
    } catch (again) {
      const r = answer(again);
      if (mayPass(r?.status, r?.data?.detail?.code)) return false;
      conflict(userId, tap, 'order_changed');
    }
    return true;
  }
}

let running: Promise<void> | null = null;

async function run(userId: string, api: QueueApi) {
  const waiting = new Set<string>(); // orders whose older step could not go: their later steps wait too
  for (;;) {
    const tap = load(userId).find((x) => !waiting.has(x.orderId));
    if (!tap) return;
    if (!(await deliver(userId, tap, api))) waiting.add(tap.orderId);
  }
}

export const courierQueue = {
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  pending: (userId: string): Tap[] => load(userId),
  conflicts: (userId: string): Conflict[] => refusals.get(userId) ?? NONE,
  add(userId: string, tap: Tap) {
    refusals.set(userId, (refusals.get(userId) ?? []).filter((c) => c.orderId !== tap.orderId));
    save(userId, [...load(userId).filter((x) => !same(x, tap)), tap]);
  },
  dismiss(userId: string, orderId: string) {
    refusals.set(userId, (refusals.get(userId) ?? []).filter((c) => c.orderId !== orderId));
    changed();
  },
  /** Send what waits, oldest first; one flush at a time so a step is never posted twice at once. */
  flush(userId: string, api: QueueApi): Promise<void> {
    running ??= run(userId, api).finally(() => { running = null; });
    return running;
  },
  clearAll() {
    forgetCourierTaps();
    this.reset();
    changed();
  },
  /** forget what is held in memory (the stored taps stay) */
  reset() {
    taps.clear();
    refusals.clear();
    running = null;
  },
};
