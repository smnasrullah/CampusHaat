/** The guided tour was removed (Phase 23-0). Nothing of it may come back: no code, anchors, keys or imports. */
import { describe, expect, it } from 'vitest';
import { clearRetiredStorage, RETIRED_KEYS } from '@/lib/retiredStorage';
import bn from '@/i18n/bn.json';
import en from '@/i18n/en.json';

const files = import.meta.glob(['/src/**/*.{ts,tsx,css}', '!/src/test/noTour.test.ts', '!/src/lib/retiredStorage.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const REMNANT = /startTour|TOUR_EVENT|tourSeen|data-tour|features\/tour|lib\/tour|['"`]tour\.|ch-tour/;

describe('no guided tour', () => {
  it('has no code, anchors or imports left', () => {
    expect(Object.keys(files).length).toBeGreaterThan(50);
    const hits = Object.entries(files).filter(([, src]) => REMNANT.test(src)).map(([path]) => path);
    expect(hits).toEqual([]);
  });
  it('has no strings left in either language', () => {
    expect('tour' in en).toBe(false);
    expect('tour' in bn).toBe(false);
  });
  it('removes the old "seen" flag from the browser', () => {
    const removed: string[] = [];
    clearRetiredStorage({ removeItem: (k) => removed.push(k) });
    expect(removed).toEqual([...RETIRED_KEYS]);
    expect(RETIRED_KEYS).toContain('ch-tour-seen');
  });
});
