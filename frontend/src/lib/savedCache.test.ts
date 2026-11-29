import { describe, expect, it } from 'vitest';
import type { CartLine, Listing } from './api';
import { bySeller, lineTotal, withLine, withWish } from './savedCache';

const item = (id: string, seller = 's1', price = '10.00') => ({ id, seller_id: seller, price }) as Listing;

describe('wishlist', () => {
  it('adds once and removes', () => {
    const a = item('a');
    expect(withWish(withWish([], a, true), a, true)).toEqual([a]);
    expect(withWish([a], a, false)).toEqual([]);
  });
});

describe('cart', () => {
  it('adds, changes in place and removes', () => {
    const a = item('a'), b = item('b');
    let lines: CartLine[] = withLine(withLine([], a, 1), b, 1);
    expect(lines.map((x) => x.listing.id)).toEqual(['b', 'a']);
    lines = withLine(lines, a, 3);
    expect(lines.map((x) => [x.listing.id, x.quantity])).toEqual([['b', 1], ['a', 3]]);
    expect(withLine(lines, b, 0)).toHaveLength(1);
  });
  it('groups by seller and totals without float drift', () => {
    const lines = [{ listing: item('a', 's1', '0.10'), quantity: 3 }, { listing: item('b', 's2', '5.00'), quantity: 1 }, { listing: item('c', 's1', '0.20'), quantity: 1 }];
    expect(bySeller(lines).map((g) => g.length)).toEqual([2, 1]);
    expect(lineTotal(bySeller(lines)[0])).toBe(0.5);
  });
});
