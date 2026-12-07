import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/lib/socket';
import { canEditMessage, dayKey, EDIT_WINDOW_MS, isMuted, tickState, withDays } from './util';

const m = (seq: number, extra: Partial<ChatMessage> = {}) => ({ id: `m${seq}`, seq, created_at: '2026-03-01T10:00:00Z', deleted: false, is_system: false, ...extra }) as ChatMessage;

describe('ticks', () => {
  const c = { others_delivered_seq: 5, others_read_seq: 3 as number | null };
  it('goes sending, sent, delivered, seen', () => {
    expect(tickState(m(9, { pending: 'sending' }), c)).toBe('sending');
    expect(tickState(m(9, { pending: 'failed' }), c)).toBe('failed');
    expect(tickState(m(6), c)).toBe('sent');
    expect(tickState(m(5), c)).toBe('delivered');
    expect(tickState(m(4), c)).toBe('delivered');
    expect(tickState(m(3), c)).toBe('seen');
  });
  it('never says seen when read receipts are hidden', () => {
    expect(tickState(m(1), { others_delivered_seq: 5, others_read_seq: null })).toBe('delivered');
  });
});

describe('editing and muting', () => {
  const now = new Date('2026-03-01T10:10:00Z').getTime();
  it('allows an edit of my own message for 15 minutes', () => {
    expect(canEditMessage(m(1), true, now)).toBe(true);
    expect(canEditMessage(m(1), false, now)).toBe(false);
    expect(canEditMessage(m(1), true, now + EDIT_WINDOW_MS)).toBe(false);
    expect(canEditMessage(m(1, { deleted: true }), true, now)).toBe(false);
    expect(canEditMessage(m(1, { pending: 'sending' }), true, now)).toBe(false);
  });
  it('knows a mute that has not run out', () => {
    expect(isMuted({ muted_until: '2026-03-01T11:00:00Z' }, now)).toBe(true);
    expect(isMuted({ muted_until: '2026-03-01T10:00:00Z' }, now)).toBe(false);
    expect(isMuted({ muted_until: null }, now)).toBe(false);
  });
});

describe('day separators', () => {
  it('uses Bangladesh time for the day', () => {
    expect(dayKey('2026-03-01T20:00:00Z')).toBe('2026-03-02'); // 02:00 the next morning in Dhaka
  });
  it('adds one marker per day', () => {
    const rows = withDays([m(1), m(2), m(3, { created_at: '2026-03-02T10:00:00Z' })]);
    expect(rows.map((r) => r.kind)).toEqual(['day', 'message', 'message', 'day', 'message']);
  });
});
