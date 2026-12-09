// @vitest-environment jsdom
/** Time since the admin's last input, shared by every tab of this browser. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IDLE_MS, WARN_MS, idleState, touch } from './idle';

const KEY = 'ch-admin-active';
const T0 = 1_800_000_000_000;
const min = (m: number, s = 0) => T0 + m * 60_000 + s * 1000;

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('idle', () => {
  it('signs out after 15 minutes, warning one minute before', () => {
    expect(IDLE_MS).toBe(15 * 60_000);
    expect(WARN_MS).toBe(60_000);
    touch(T0);
    expect(idleState(min(13, 59))).toBe('active');
    expect(idleState(min(14))).toBe('warn');
    expect(idleState(min(14, 59))).toBe('warn');
    expect(idleState(min(15))).toBe('expired');
  });

  it('a clock jump (a laptop that slept) is expired at once', () => {
    touch(T0);
    expect(idleState(min(120))).toBe('expired');
  });

  it('input in another tab counts', () => {
    touch(T0);
    expect(idleState(min(14, 30))).toBe('warn');
    localStorage.setItem(KEY, String(min(14, 20))); // the other tab wrote it
    expect(idleState(min(14, 30))).toBe('active');
  });

  it('keeps only a timestamp', () => {
    touch(T0);
    expect(localStorage.getItem(KEY)).toBe(String(T0));
  });

  it('without a stored time nothing is expired', () => {
    expect(idleState(min(500))).toBe('active');
  });

  it('works when storage throws', () => {
    const proto = Object.getPrototypeOf(localStorage) as Storage;
    const [get, set] = [proto.getItem, proto.setItem];
    proto.getItem = () => { throw new Error('blocked'); };
    proto.setItem = () => { throw new Error('blocked'); };
    try {
      touch(T0);
      expect(idleState(min(14))).toBe('warn');
      expect(idleState(min(15))).toBe('expired');
    } finally {
      proto.getItem = get;
      proto.setItem = set;
    }
  });
});
