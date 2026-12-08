// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { CountBadge, capCount } from './CountBadge';

describe('CountBadge', () => {
  it('caps at 99+', () => {
    expect(capCount(5)).toBe('5');
    expect(capCount(99)).toBe('99');
    expect(capCount(100)).toBe('99+');
    expect(capCount(12345)).toBe('99+');
  });

  it('shows nothing for zero or less', () => {
    expect(render(<CountBadge n={0} />).container.innerHTML).toBe('');
    expect(render(<CountBadge n={-2} />).container.innerHTML).toBe('');
  });

  it('says the real number to screen readers, the capped one to the eye', () => {
    const { container } = render(<CountBadge n={150} />);
    expect(container.querySelector('[aria-hidden]')?.textContent).toMatch(/99\+|৯৯\+/);
    expect(container.querySelector('.sr-only')?.textContent).toMatch(/150|১৫০/);
  });

  it('replays its pop when the number changes, not on every render', () => {
    const { container, rerender } = render(<CountBadge n={2} />);
    const first = container.querySelector('[data-count]');
    rerender(<CountBadge n={2} />);
    expect(container.querySelector('[data-count]')).toBe(first);
    rerender(<CountBadge n={3} />);
    expect(container.querySelector('[data-count]')).not.toBe(first);
    expect(container.querySelector('[data-count]')?.className).toContain('anim-bump');
  });
});
