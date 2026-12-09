/** Why live connections drop, for the server log (POST /telemetry/realtime; docs/RUNBOOK.md). Reason codes only: no
 *  user, no URL. Plain fetch, not the api client: a report that fails says nothing about the server being down, and
 *  must never trigger the "waking up" check or a token refresh. */
import type { DropInfo } from './socket';

export const REPORT_EVERY_MS = 60_000;
let last = -Infinity;

export function reportDrop(d: DropInfo): void {
  const now = Date.now();
  if (now - last < REPORT_EVERY_MS) return;
  last = now;
  const body = JSON.stringify({ code: d.code, attempt: Math.min(d.attempt, 10_000), connected_ms: Math.max(0, Math.round(d.connectedMs)), hidden: d.hidden });
  void fetch('/api/v1/telemetry/realtime', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
}

/** Tests only. */
export function resetTelemetry(): void { last = -Infinity; }
