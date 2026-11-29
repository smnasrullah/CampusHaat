import { describe, expect, it } from 'vitest';
import { addPhotos, MAX_PHOTO_BYTES, moveItem } from './photos';

const jpg = (size = 10) => ({ type: 'image/jpeg', size });

describe('addPhotos', () => {
  it('rejects wrong types and oversize files but keeps the good ones', () => {
    const r = addPhotos([jpg(), { type: 'image/gif', size: 1 }, jpg(MAX_PHOTO_BYTES + 1), jpg()], 0);
    expect(r.accepted).toHaveLength(2);
    expect(r.error).toBe('invalid_image');
  });
  it('stops at six including those already picked', () => {
    const r = addPhotos([jpg(), jpg(), jpg()], 5);
    expect(r.accepted).toHaveLength(1);
    expect(r.error).toBe('too_many_images');
  });
});

describe('moveItem', () => {
  it('moves one item and ignores out of range targets', () => {
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});
