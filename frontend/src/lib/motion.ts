/** The motion language (docs/07-UIUX.md "Motion"). Every animated component takes its timing from here.
 *  Only transform and opacity move. Under reduced motion (OS setting or Profile → Reduce effects) every variant becomes
 *  an instant change with no movement: use `useMotion().v(variant)`, never a variant directly. */
import type { Transition, Variant, Variants } from 'framer-motion';
import { useEffectsEnabled } from './effects';

/** Seconds: press feedback · small popups · sheets and route changes · counters and celebrations. */
export const DUR = { instant: 0.12, quick: 0.2, standard: 0.32, slow: 0.5 } as const;

export const EASE = {
  /** things that move or change on screen */
  standard: [0.2, 0, 0, 1],
  /** things arriving */
  enter: [0.05, 0.7, 0.1, 1],
  /** things leaving: faster than they came */
  exit: [0.3, 0, 0.8, 0.15],
} as const;

/** Movement between two places: the tab indicator, a dragged sheet settling. */
export const SPRING = { type: 'spring', stiffness: 420, damping: 32 } as const;

const enter = (duration: number = DUR.quick): Transition => ({ duration, ease: EASE.enter });
const exit = (duration: number = DUR.quick): Transition => ({ duration: duration * 0.75, ease: EASE.exit });

export const fade: Variants = { hidden: { opacity: 0, transition: exit() }, visible: { opacity: 1, transition: enter() } };
export const rise: Variants = { hidden: { opacity: 0, y: 8, transition: exit() }, visible: { opacity: 1, y: 0, transition: enter(DUR.standard) } };
export const pop: Variants = { hidden: { opacity: 0, scale: 0.96, transition: exit() }, visible: { opacity: 1, scale: 1, transition: enter() } };
export const sheetRight: Variants = { hidden: { x: '100%', transition: exit(DUR.standard) }, visible: { x: 0, transition: enter(DUR.standard) } };
export const sheetBottom: Variants = { hidden: { y: '100%', transition: exit(DUR.standard) }, visible: { y: 0, transition: enter(DUR.standard) } };
/** A saved heart: a quick overshoot. */
export const burst: Variants = { idle: { scale: 1 }, active: { scale: [1, 1.35, 1], transition: { duration: DUR.standard, ease: EASE.standard } } };
/** A count badge whose number changed. */
// (keyframes, so no spring: framer-motion springs move between two values only)
export const bump: Variants = { idle: { scale: 1 }, active: { scale: [1, 1.25, 1], transition: { duration: DUR.quick, ease: EASE.standard } } };

const MOVEMENT = new Set(['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotate']);

/** The same variant without movement and without duration: the end state appears at once. */
function instant(variants: Variants): Variants {
  const out: Variants = {};
  for (const [name, value] of Object.entries(variants)) {
    if (typeof value === 'function') { out[name] = value; continue; }
    const kept = Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k]) => !MOVEMENT.has(k) && k !== 'transition'));
    out[name] = { ...kept, transition: { duration: 0 } } as Variant;
  }
  return out;
}

export function useMotion(): { reduced: boolean; v: <T extends Variants>(variants: T) => T } {
  const reduced = !useEffectsEnabled();
  return { reduced, v: <T extends Variants>(variants: T) => (reduced ? (instant(variants) as T) : variants) };
}
