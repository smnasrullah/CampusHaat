import { Easing, interpolate, random, useVideoConfig } from 'remotion';

export const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
/** the motion language of the site (tailwind.config.js): standard / enter / exit curves */
export const E = { standard: Easing.bezier(0.2, 0, 0.0, 1), enter: Easing.bezier(0.05, 0.7, 0.1, 1), exit: Easing.bezier(0.3, 0, 0.8, 0.15), inOut: Easing.bezier(0.45, 0, 0.2, 1) };

/** 0..1 progress of `frame` through [start, start+dur] */
export const prog = (frame: number, start: number, dur: number, easing: (t: number) => number = E.enter) =>
  dur <= 0 ? (frame >= start ? 1 : 0) : interpolate(frame, [start, start + dur], [0, 1], { ...CLAMP, easing });
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const range = (frame: number, input: number[], output: number[], easing?: (t: number) => number) =>
  interpolate(frame, input, output, { ...CLAMP, easing });

export function useLayout() {
  const { width, height } = useVideoConfig();
  return { w: width, h: height, v: height > width };
}

/** polyline helpers: position at distance `d` along points */
export function polyLength(pts: [number, number][]) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; }
export function polyAt(pts: [number, number][], d: number): { x: number; y: number; angle: number } {
  let rest = d;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i]; const seg = Math.hypot(x1 - x0, y1 - y0);
    if (rest <= seg || i === pts.length - 1) { const t = Math.min(1, rest / seg); return { x: mix(x0, x1, t), y: mix(y0, y1, t), angle: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI }; }
    rest -= seg;
  }
  return { x: pts[0][0], y: pts[0][1], angle: 0 };
}
export const rnd = (seed: string | number) => random(seed);
