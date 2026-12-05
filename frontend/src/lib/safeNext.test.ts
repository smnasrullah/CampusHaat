import { describe, expect, it } from 'vitest';
import { safeNext, withNext } from './safeNext';

describe('safeNext', () => {
  it('keeps an app path', () => expect(safeNext('/listing/1?x=1')).toBe('/listing/1?x=1'));
  it('drops the pages that would loop after sign-in', () => {
    for (const loop of ['/change-password', '/login?next=/app', '/register', '/Login/', '/app/../login']) expect(safeNext(loop), loop).toBeNull();
  });
  it('never leaves the site (open redirect)', () => {
    const bad = [
      'https://evil.example', '//evil.example', '///evil.example', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)',
      'data:text/html,x', '/\t/evil.example', '/\n/evil.example', ' //evil.example', 'evil.example', '/..//evil.example', '/.//evil.example', '', null,
    ];
    for (const next of bad) expect(safeNext(next), JSON.stringify(next)).toBeNull();
  });
  it('leaves an encoded slash as part of the path', () => expect(safeNext('/%2F%2Fevil.example')).toBe('/%2F%2Fevil.example'));
});

describe('withNext', () => {
  it('encodes the way back', () => expect(withNext('/login', '/listing/1?a=b&c=d')).toBe('/login?next=%2Flisting%2F1%3Fa%3Db%26c%3Dd'));
  it('adds nothing for the home page or an unsafe target', () => {
    for (const next of ['/', '//evil.example', null, '/login']) expect(withNext('/register', next), String(next)).toBe('/register');
  });
});
