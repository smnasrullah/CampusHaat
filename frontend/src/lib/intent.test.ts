// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { rememberIntent, takeIntent } from './intent';

describe('intent', () => {
  beforeEach(() => sessionStorage.clear());

  it('is done once, on the page it was asked on', () => {
    rememberIntent('/listing/1', 'buy');
    expect(takeIntent('/listing/2')).toBeNull();
    expect(takeIntent('/listing/1')).toBe('buy');
    expect(takeIntent('/listing/1')).toBeNull();
  });

  it('goes stale', () => {
    rememberIntent('/listing/1', 'cart', 0);
    expect(takeIntent('/listing/1', 2 * 60 * 60 * 1000)).toBeNull();
  });

  it('ignores rubbish', () => {
    sessionStorage.setItem('ch-intent', '{not json');
    expect(takeIntent('/listing/1')).toBeNull();
  });
});
