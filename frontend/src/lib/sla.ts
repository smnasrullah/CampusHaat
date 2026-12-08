/** How a new order stands against the shop's "accept within" time. A warning only: nothing happens by itself. */
export type TimerLevel = 'ok' | 'soon' | 'late';

/** `minutes`: what is left while on time, how far past once late. */
export function acceptTimer(createdAt: string, allowed: number, now = Date.now()): { level: TimerLevel; minutes: number } {
  const passed = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
  if (passed >= allowed) return { level: 'late', minutes: passed - allowed };
  return { level: passed >= allowed * 0.75 ? 'soon' : 'ok', minutes: allowed - passed };
}
