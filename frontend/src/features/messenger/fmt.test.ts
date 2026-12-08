// @vitest-environment jsdom
/** A message's time is 24-hour Bangladesh time in both languages (Bangla digits never sit next to a Latin "AM"). */
import { afterAll, describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import { timeFmt } from './fmt';

afterAll(() => setLanguage('en'));

describe('message time', () => {
  it('Bangla: Bangla digits, 24-hour, no AM / PM', async () => {
    await setLanguage('bn');
    expect(timeFmt('2026-12-08T05:30:00Z')).toBe('১১:৩০');
    expect(timeFmt('2026-12-08T08:32:00Z')).toBe('১৪:৩২');
  });

  it('English: 24-hour', async () => {
    await setLanguage('en');
    expect(timeFmt('2026-12-08T08:32:00Z')).toBe('14:32');
    expect(timeFmt('2026-12-08T18:05:00Z')).toBe('00:05'); // past midnight in Dhaka
  });
});
