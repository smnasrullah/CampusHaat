import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPORT_EVERY_MS, reportDrop, resetTelemetry } from './telemetry';

const drop = { code: 1006, attempt: 2, connectedMs: 61_000, hidden: false };
let sent: { url: string; body: unknown }[] = [];

beforeEach(() => {
  sent = [];
  resetTelemetry();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)) }); return new Response(null, { status: 204 }); }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('reportDrop', () => {
  it('sends reason codes only, in the API\'s field names', () => {
    reportDrop(drop);
    expect(sent).toEqual([{ url: '/api/v1/telemetry/realtime', body: { code: 1006, attempt: 2, connected_ms: 61_000, hidden: false } }]);
  });

  it('at most once a minute per tab, however often the socket drops', () => {
    for (let i = 0; i < 10; i++) reportDrop(drop);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(REPORT_EVERY_MS);
    reportDrop(drop);
    expect(sent).toHaveLength(2);
  });

  it('a failed report is dropped quietly (no unhandled rejection, no retry)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(() => reportDrop(drop)).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
  });
});
