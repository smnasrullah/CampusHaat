import { describe, expect, it } from 'vitest';
import { shortcutFor } from './shortcuts';

describe('shortcutFor', () => {
  it('g then a letter goes to a page', () => {
    expect(shortcutFor('g', false)).toEqual({ kind: 'prefix' });
    expect(shortcutFor('k', true)).toEqual({ kind: 'go', to: '/admin/kyc' });
    expect(shortcutFor('g', true)).toEqual({ kind: 'go', to: '/admin/audit' });
  });
  it('single keys', () => {
    expect(shortcutFor('/', false)?.kind).toBe('search');
    expect(shortcutFor('?', false)?.kind).toBe('help');
    expect(shortcutFor('x', false)).toBeNull();
    expect(shortcutFor('z', true)).toBeNull();
  });
});
