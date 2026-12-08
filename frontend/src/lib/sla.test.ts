import { describe, expect, it } from 'vitest';
import { acceptTimer } from './sla';

const at = (minutesAgo: number, now = Date.parse('2026-12-08T12:00:00Z')) => ({ created: new Date(now - minutesAgo * 60_000).toISOString(), now });

describe('the accept timer', () => {
  it('counts down, warns from three quarters of the time, then says how late', () => {
    const t = (ago: number) => { const x = at(ago); return acceptTimer(x.created, 60, x.now); };
    expect(t(0)).toEqual({ level: 'ok', minutes: 60 });
    expect(t(44)).toEqual({ level: 'ok', minutes: 16 });
    expect(t(45)).toEqual({ level: 'soon', minutes: 15 });
    expect(t(60)).toEqual({ level: 'late', minutes: 0 });
    expect(t(75)).toEqual({ level: 'late', minutes: 15 });
  });

  it('never promises more than the whole time when clocks disagree', () => {
    const x = at(-3);
    expect(acceptTimer(x.created, 30, x.now)).toEqual({ level: 'ok', minutes: 30 });
  });
});
