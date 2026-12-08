/** WCAG AA contrast of the design tokens in index.css, in both themes and every role skin. */
import { describe, expect, it } from 'vitest';
import css from '../index.css?raw';

/** `--name: h s% l%` declarations of the rule with exactly this selector. */
function vars(selector: string): Record<string, string> {
  const esc = selector.replace(/[.[\]'():]/g, '\\$&');
  const out: Record<string, string> = {};
  for (const m of css.matchAll(new RegExp(`^\\s*${esc} \\{([^}]*)\\}`, 'gm'))) for (const d of m[1].matchAll(/--([\w-]+): (\d+ \d+% \d+%)/g)) out[d[1]] = d[2];
  return out;
}

function rgb(hsl: string): number[] {
  const [h, s, l] = hsl.split(' ').map((x) => parseFloat(x));
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
const luminance = (c: number[]) => c.reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);
const ratio = (a: number[], b: number[]) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (top: number[], under: number[], alpha: number) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));

const light = vars(':root');
const dark = { ...light, ...vars('.dark') };
const themes = [
  ...['user', 'shop', 'delivery', 'admin'].flatMap((role) => [
    [`light ${role}`, { ...light, ...vars(`[data-role='${role}']`) }] as const,
    [`dark ${role}`, { ...dark, ...vars(`[data-role='${role}']`), ...vars('.dark'), ...vars(`.dark[data-role='${role}']`) }] as const,
  ]),
];

// outdoor mode sits on top of the delivery skin and must be stronger than AA: 7:1 for words
const outdoorLight = { ...light, ...vars(`[data-role='delivery']`), ...vars(`html:not(.dark)[data-contrast='high']`) };
const outdoorDark = { ...dark, ...vars(`[data-role='delivery']`), ...vars('.dark'), ...vars(`.dark[data-role='delivery']`), ...vars(`html.dark[data-contrast='high']`) };
const outdoor = [['light outdoor', outdoorLight] as const, ['dark outdoor', outdoorDark] as const];

describe.each(outdoor)('%s', (_name, t) => {
  it.each([['fg', 'bg'], ['fg', 'card'], ['muted-fg', 'card'], ['muted-fg', 'muted'], ['primary', 'card'], ['primary-fg', 'primary'], ['success', 'card'], ['danger', 'card'], ['warn', 'card']])('%s on %s is at least 7:1', (fg, bg) => expect(ratio(rgb(t[fg]), rgb(t[bg]))).toBeGreaterThanOrEqual(7));
});

describe.each([...themes, ...outdoor])('%s', (_name, t) => {
  const c = (k: string) => { expect(t[k], `--${k}`).toBeTruthy(); return rgb(t[k]); };
  it.each([
    ['fg', 'bg'], ['fg', 'card'], ['fg', 'muted'], ['muted-fg', 'bg'], ['muted-fg', 'card'], ['muted-fg', 'muted'],
    ['primary', 'bg'], ['primary', 'card'], ['primary-fg', 'primary'], ['accent-fg', 'accent'],
    ['danger', 'card'], ['danger-fg', 'danger'], ['success', 'card'], ['success-fg', 'success'], ['warn', 'card'], ['warn', 'bg'],
    // Phase 17 surfaces
    ['fg', 'surface-2'], ['muted-fg', 'surface-2'], ['primary', 'primary-soft'], ['fg', 'primary-soft'], ['info-fg', 'info'], ['info', 'card'],
  ])('%s on %s is at least 4.5:1', (fg, bg) => expect(ratio(c(fg), c(bg))).toBeGreaterThanOrEqual(4.5));

  // badges: coloured text on a 12% tint of the same colour
  it.each(['primary', 'success', 'warn', 'danger'])('%s badge text on its tint', (k) => {
    for (const under of ['card', 'bg']) expect(ratio(c(k), mix(c(k), c(under), 0.12)), under).toBeGreaterThanOrEqual(4.5);
  });

  // non-text: input borders and rating stars
  it.each([['field-border', 'card'], ['rating', 'card']])('%s against %s is at least 3:1', (a, b) => expect(ratio(c(a), c(b))).toBeGreaterThanOrEqual(3));
});
