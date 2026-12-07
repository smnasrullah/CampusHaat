/**
 * Is the server there at all? A failed request only raises the question; a separate ping answers it, so one broken or
 * slow endpoint never covers the whole site (components/ServerDown.tsx). Being offline is the PWA's banner, not this.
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

const ping = () => axios.get(PING, { timeout: 5000 }).then(() => true, (e) => !isUnreachable(e));

let down = false;
let pending: Promise<void> | null = null;
let blip = 1500; // ms: `uvicorn --reload` and a restarting container are gone for a moment
const listeners = new Set<() => void>();
const set = (value: boolean) => {
  if (down === value) return;
  down = value;
  listeners.forEach((l) => l());
};

export const serverStatus = {
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  isDown: () => down,
  /** Resolves once a running check has its answer. */
  settled: () => pending ?? Promise.resolve(),
  /** Call with any failed request. */
  note(err: unknown): void {
    if (down || pending || !isUnreachable(err) || navigator.onLine === false) return;
    pending = (async () => {
      if (await ping()) return;
      await new Promise((r) => setTimeout(r, blip));
      set(!(await ping()));
    })().finally(() => { pending = null; });
  },
  /** The Retry button. True when the server answers again. */
  async retry(): Promise<boolean> {
    const up = await ping();
    if (up) set(false);
    return up;
  },
  /** Tests only. */
  reset(blipMs = 1500): void { blip = blipMs; pending = null; set(false); },
};
