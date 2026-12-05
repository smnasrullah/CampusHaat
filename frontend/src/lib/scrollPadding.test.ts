/** Keyboard focus must never land under the sticky header (WCAG 2.4.11). The header is taller on phones (search on its
 *  own row), so the scroll padding has to follow --header-h, not a fixed size. */
import { describe, expect, it } from 'vitest';
import css from '../index.css?raw';

describe('scroll padding', () => {
  it('keeps focused controls below the sticky header at every width', () => {
    expect(css).toMatch(/scroll-padding-top:\s*calc\(var\(--header-h\)\s*\+/);
  });
});
