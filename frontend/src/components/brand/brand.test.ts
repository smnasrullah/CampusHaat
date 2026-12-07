/** One logo: `<Logo>` is the only way to put the CampusHaat brand on a screen (docs/BRAND.md). */
import { describe, expect, it } from 'vitest';

const files = import.meta.glob('../../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const source = Object.entries(files).filter(([p]) => !/\.test\.tsx?$/.test(p));
const outside = source.filter(([p]) => p !== './Logo.tsx');

/** File names the brand has never shipped under, or that older drafts used: nothing may link to them. */
const OLD_NAMES = /\b(logo\.(png|svg|jpe?g|webp)|logo-old|old-logo|icon-(192|512)\.png|brand\/box|\/logo\/)/i;

describe('one logo', () => {
  it('finds the source files', () => {
    expect(source.length).toBeGreaterThan(100);
    expect(source.some(([p]) => p === './Logo.tsx')).toBe(true);
  });

  it('keeps the mark private to components/brand/Logo.tsx', () => {
    expect(outside.filter(([, s]) => /\bArcadeMark\b/.test(s)).map(([p]) => p)).toEqual([]);
  });

  it('has no second copy of the mark drawn by hand', () => {
    expect(outside.filter(([, s]) => s.includes('M18 54V27a14 14 0 0 1 28 0v27Z')).map(([p]) => p)).toEqual([]);
  });

  it('never refers to an old logo file', () => {
    expect(source.filter(([, s]) => OLD_NAMES.test(s)).map(([p]) => p)).toEqual([]);
  });

  it('does not stand a generic icon in for the logo next to the app name', () => {
    const offenders = source.filter(([, s]) => /<(GraduationCap|Package|Store)\b[^>]*\/>\s*\{t\('app\.(name|wordmark)'\)\}/.test(s));
    expect(offenders.map(([p]) => p)).toEqual([]);
  });
});
