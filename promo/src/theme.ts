/** Dark-theme tokens of the real site (frontend/src/index.css, `.dark`), as the same HSL triplets. */
const hsl = (t: string, a?: number) => (a === undefined ? `hsl(${t})` : `hsl(${t} / ${a})`);
export const T = {
  bg: hsl('200 24% 8%'), card: hsl('200 20% 12%'), muted: hsl('200 16% 17%'), border: hsl('200 14% 23%'),
  fg: hsl('44 24% 94%'), mutedFg: hsl('190 10% 70%'),
  primary: hsl('168 66% 50%'), primaryFg: hsl('200 40% 7%'), primarySoft: hsl('166 50% 14%'),
  accent: hsl('41 96% 62%'), accentFg: hsl('30 60% 10%'),
  danger: hsl('2 88% 72%'), success: hsl('143 56% 58%'), info: hsl('212 90% 72%'),
  a: (token: 'primary' | 'accent' | 'fg' | 'danger' | 'success', alpha: number) =>
    hsl({ primary: '168 66% 50%', accent: '41 96% 62%', fg: '44 24% 94%', danger: '2 88% 72%', success: '143 56% 58%' }[token], alpha),
  // brief palette: deep green-teal backgrounds
  deep0: '#0B1F1C', deep1: '#102B27',
  brick: '#a5472f', brickDark: '#7a3322', brickLight: '#c05a3d', trim: '#efe5d3',
} as const;
export const FONT = `'Hind Siliguri', 'Inter', system-ui, sans-serif`;
