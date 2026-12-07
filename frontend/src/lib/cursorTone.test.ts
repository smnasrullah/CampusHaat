import { describe, expect, it } from 'vitest';
import { contrast, CURSOR_INK, CURSOR_LIGHT, over, parseColor, toneFor } from './cursorTone';

describe('parseColor', () => {
  it('reads the forms getComputedStyle returns', () => {
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30, 1]);
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30, 0.5]);
    expect(parseColor('rgb(10 20 30 / 25%)')).toEqual([10, 20, 30, 0.25]);
    expect(parseColor('color(srgb 1 0 0 / 0.5)')).toEqual([255, 0, 0, 0.5]);
    expect(parseColor('transparent')).toEqual([0, 0, 0, 0]);
  });
  it('says unknown for what it cannot read', () => {
    expect(parseColor('')).toBeNull();
    expect(parseColor('oklch(0.5 0.1 200)')).toBeNull();
    expect(parseColor('rgb(a b c)')).toBeNull();
  });
});

describe('contrast', () => {
  it('is 21 for black on white and 1 for the same colour', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([9, 9, 9], [9, 9, 9])).toBe(1);
  });
  it('composites a translucent colour over what is under it', () => {
    expect(over([0, 0, 0, 0.5], [255, 255, 255])).toEqual([127.5, 127.5, 127.5]);
  });
});

describe('toneFor', () => {
  it('uses a white ring on dark backgrounds and an ink ring on light ones', () => {
    expect(toneFor([8, 12, 18])).toBe('light');
    expect(toneFor([248, 246, 241])).toBe('dark');
  });
  it('uses the two-tone ring on photos and gradients, whatever their average colour', () => {
    expect(toneFor([8, 12, 18], true)).toBe('dual');
    expect(toneFor([248, 246, 241], true)).toBe('dual');
  });
  it('never picks a ring that fails on a background that suits neither', () => {
    // the brand green and amber, and a mid grey: neither white nor ink reaches 4.5:1 on all of them
    for (const bg of [[7, 106, 85], [255, 181, 46], [128, 128, 128], [200, 90, 40]] as [number, number, number][]) {
      const tone = toneFor(bg);
      if (tone === 'light') expect(contrast(CURSOR_LIGHT, bg)).toBeGreaterThanOrEqual(4.5);
      if (tone === 'dark') expect(contrast(CURSOR_INK, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('white or ink always reaches 3:1 on any background, which is why the two-tone ring cannot vanish', () => {
    for (let v = 0; v <= 255; v += 5) for (const bg of [[v, v, v], [v, 255 - v, 128], [255, v, 0]] as [number, number, number][]) {
      expect(Math.max(contrast(CURSOR_LIGHT, bg), contrast(CURSOR_INK, bg))).toBeGreaterThanOrEqual(3);
    }
  });
});
