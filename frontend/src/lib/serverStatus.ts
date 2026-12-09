/**
 * Is the server there at all? A failed request only raises the question; a separate ping answers it, so one broken or
 * slow endpoint never covers the whole site.
 *
 * ok → (no answer for WAKING_AFTER_MS) waking → (still none after WAKE_GRACE_MS) down.
 * "waking" is the slim line (components/ConnectionBanner.tsx): a host that sleeps when idle (Render's free plan) takes
 * up to a minute to answer again, and that is not a broken site. "down" is the full page (components/ServerDown.tsx).
 * Being offline is the browser's matter, not this.
 */
import axios, { type AxiosError } from 'axios';

const PING = '/api/v1/public/config';
/** No answer at all, or a proxy answering for a server that is not there (its answer carries no error code of ours). */
export function isUnreachable(err: unknown): boolean {
  const e = err as AxiosError<{ detail?: { code?: string } }>;
  if (axios.isCancel(err) || !e?.isAxiosError) return false;
  if (!e.response) return true;
  return [502, 503, 504].includes(e.response.status) && !e.response.data?.detail?.code;
}

export type ApiPhase = 'ok' | 'waking' | 'down';
/** no answer for this long, continuously, before the "waking up" line */
export const WAKING_AFTER_MS = 8000;
/** and this long before the full "cannot reach the server" page */
export const WAKE_GRACE_MS = 90_000;
const STEP_MS = 5000;
const DEFAULT = { blip: 1500, waking: WAKING_AFTER_MS, grace: WAKE_GRACE_MS, step: STEP_MS };

const ping = () => axios.get(PING, { timeout: 5000 }).then(() => true, (e) => !isUnreachable(e));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let phase: ApiPhase = 'ok';
let pending: Promise<void> | null = null;
let timing = { ...DEFAULT };
const listeners = new Set<() => void>();
const set = (value: ApiPhase) => {
  if (phase === value) return;
  phase = value;
  listeners.forEach((l) => l());
};

/** Ask again until the server answers or the grace period is over. */
async function watch(): Promise<void> {
  if (await ping()) return; // one endpoint failed, the server is fine
  const start = Date.now();
  let wait = timing.blip; // `uvicorn --reload` and a restarting container are gone for a moment
  for (;;) {
    await sleep(wait);
    if (navigator.onLine === false) return set('ok'); // the offline line speaks now; the next failure asks again
    if (await ping()) return set('ok');
    const gone = Date.now() - start;
    if (gone >= timing.grace) return set('down');
    if (gone >= timing.waking) set('waking');
    wait = timing.step;
  }
}

export const serverStatus = {
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  phase: () => phase,
  isDown: () => phase === 'down',
  /** A check is running or the server has not answered yet. */
  checking: () => pending !== null || phase !== 'ok',
  /** Resolves once a running check has its answer. */
  settled: () => pending ?? Promise.resolve(),
  /** Call with any failed request. */
  note(err: unknown): void {
    if (phase === 'down' || pending || !isUnreachable(err) || navigator.onLine === false) return;
    pending = watch().finally(() => { pending = null; });
  },
  /** The Retry button. True when the server answers again. */
  async retry(): Promise<boolean> {
    const up = await ping();
    if (up) set('ok');
    return up;
  },
  /** Tests only. 0 = no waiting at all: the first unanswered ping means down. */
  reset(ms?: number): void {
    timing = ms === undefined ? { ...DEFAULT } : { blip: ms, waking: ms, grace: ms, step: ms };
    pending = null;
    set('ok');
  },
};
