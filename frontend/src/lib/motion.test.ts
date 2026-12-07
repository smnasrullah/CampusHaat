// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setReduceEffects } from './effects';
import { DUR, EASE, rise, SPRING, useMotion } from './motion';

afterEach(() => setReduceEffects(false));

describe('motion tokens', () => {
  it('has exactly the four durations of the motion language', () => {
    expect(Object.values(DUR)).toEqual([0.12, 0.2, 0.32, 0.5]);
  });

  it('has the three easing curves and the spring', () => {
    expect(EASE).toEqual({ standard: [0.2, 0, 0, 1], enter: [0.05, 0.7, 0.1, 1], exit: [0.3, 0, 0.8, 0.15] });
    expect(SPRING).toMatchObject({ type: 'spring', stiffness: 420, damping: 32 });
  });
});

describe('useMotion', () => {
  it('keeps the movement when effects are on', () => {
    const { result } = renderHook(() => useMotion());
    expect(result.current.reduced).toBe(false);
    expect(result.current.v(rise).hidden).toMatchObject({ opacity: 0, y: 8 });
  });

  it('makes every variant an instant change without movement when effects are reduced', () => {
    setReduceEffects(true);
    const { result } = renderHook(() => useMotion());
    expect(result.current.reduced).toBe(true);
    const hidden = result.current.v(rise).hidden as Record<string, unknown>;
    expect(hidden).not.toHaveProperty('y');
    expect(hidden.transition).toEqual({ duration: 0 });
    const visible = result.current.v(rise).visible as Record<string, unknown>;
    expect(visible.transition).toEqual({ duration: 0 });
  });
});
