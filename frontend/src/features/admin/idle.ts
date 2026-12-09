/** When the admin last used this browser (any tab): a timestamp in localStorage, nothing personal. The server also
 *  ends an admin session after 12 h and refuses to renew one left unused, so this is the friendly half of the rule. */
export const IDLE_MS = 15 * 60_000;
export const WARN_MS = 60_000;
const KEY = 'ch-admin-active';
let memory: number | null = null; // storage can throw (private mode, blocked): fall back to this tab only

export function touch(now: number): void {
  memory = now;
  try {
    localStorage.setItem(KEY, String(now));
  } catch {
    /* this tab only */
  }
}

function last(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v > 0 ? v : null;
  } catch {
    return memory;
  }
}

/** No stored time means nothing is known yet (the guard records one): never a reason to sign out. */
export function idleState(now: number): 'active' | 'warn' | 'expired' {
  const at = last();
  if (at === null) return 'active';
  const idle = now - at;
  if (idle >= IDLE_MS) return 'expired';
  return idle >= IDLE_MS - WARN_MS ? 'warn' : 'active';
}

export function hasActivity(): boolean {
  return last() !== null;
}
