/**
 * Which cursor ring is readable on a background? Pure colour maths (WCAG relative luminance), so it is unit tested;
 * `components/fx/CursorFX.tsx` feeds it the colour under the pointer.
 */
export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];
/** `light`: a white ring (dark backgrounds); `dark`: an ink ring (light backgrounds); `dual`: white ring with a dark halo on both sides (photos, gradients, mid tones). */
export type Tone = 'light' | 'dark' | 'dual';

export const CURSOR_LIGHT: RGB = [255, 255, 255];
/** Must match `--cursor-dark` in index.css (hsl 215 32% 8%). */
export const CURSOR_INK: RGB = [14, 20, 27];
/** A ring is "readable on its own" from this contrast (WCAG AA for text). */
export const RING_CONTRAST = 4.5;

const num = (s: string) => parseFloat(s);

/** `rgb(1 2 3)`, `rgba(1, 2, 3, .5)`, `rgb(1 2 3 / 50%)` and `color(srgb 0.1 0.2 0.3 / 0.5)`; anything else is unknown (null). */
export function parseColor(css: string): RGBA | null {
  const s = css.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  const m = /^(rgba?|color)\(\s*(?:srgb\s+)?([^)]*)\)$/.exec(s);
  if (!m) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const scale = m[1] === 'color' ? 255 : 1;
  const [r, g, b] = parts.slice(0, 3).map((p) => num(p) * scale);
  const aRaw = parts[3];
  const a = aRaw === undefined ? 1 : aRaw.endsWith('%') ? num(aRaw) / 100 : num(aRaw);
  if ([r, g, b, a].some(Number.isNaN)) return null;
  return [r, g, b, Math.min(1, Math.max(0, a))];
}

/** `top` painted over an opaque colour. */
export function over(top: RGBA, under: RGB): RGB {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a)];
}

export function luminance([r, g, b]: RGB): number {
  const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The ring that reads best on this background. `busy`: an image, video, gradient or canvas, where one colour is not enough. */
export function toneFor(bg: RGB, busy = false): Tone {
  if (busy) return 'dual';
  if (contrast(CURSOR_LIGHT, bg) >= RING_CONTRAST) return 'light';
  if (contrast(CURSOR_INK, bg) >= RING_CONTRAST) return 'dark';
  return 'dual';
}
