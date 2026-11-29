import { describe, expect, it } from 'vitest';
import { safeNext } from './safeNext';

describe('safeNext', () => {
  it('keeps an app path', () => expect(safeNext('/listing/1?x=1')).toBe('/listing/1?x=1'));
  it('drops the pages that would loop after sign-in', () => {
    expect(safeNext('/change-password')).toBeNull();
    expect(safeNext('/login?next=/app')).toBeNull();
  });
  it('never leaves the site', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '', null]) expect(safeNext(bad), String(bad)).toBeNull();
  });
});
