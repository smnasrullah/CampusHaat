import { CSSProperties, ReactNode } from 'react';
import { useCurrentFrame } from 'remotion';
import { FONT, T } from '../theme';
import { E, prog, useLayout, mix } from '../lib';

/** stroke icons on a 24 grid (hand-drawn set, same look as the site's line icons) */
const ICONS: Record<string, ReactNode> = {
  book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /><path d="M9 8h6" /></>,
  medical: <><rect x="5" y="4" width="14" height="17" rx="2.5" /><path d="M9 4V3h6v1M12 9v6M9 12h6" /></>,
  calculator: <><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><path d="M8 7h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" /></>,
  ruler: <><path d="M3 17 17 3l4 4L7 21z" /><path d="m7 13 2 2M10 10l2 2M13 7l2 2" /></>,
  flask: <><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3" /><path d="M7.5 15h9" /></>,
  briefcase: <><rect x="3" y="7" width="18" height="13" rx="2.5" /><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18" /></>,
  stethoscope: <><path d="M6 3v6a4 4 0 0 0 8 0V3M10 13v2a5 5 0 0 0 10 0v-1" /><circle cx="20" cy="12" r="2" /></>,
  laptop: <><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 20h20" /></>,
  parcel: <><path d="m12 3 8 4v10l-8 4-8-4V7z" /><path d="m4 7 8 4 8-4M12 11v10" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2.5" /></>,
  shield: <><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  chat: <><path d="M4 5h16v11H9l-5 4z" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  plane: <><path d="M21 3 3 10.5l6.5 2.5L12 20z" /><path d="M9.5 13 21 3" /></>,
  id: <><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="11" r="2.2" /><path d="M5.5 16c.6-2 2-2.8 3.5-2.8s2.9.8 3.5 2.8M14.5 10h4M14.5 13.5h3" /></>,
  bike: <><circle cx="6" cy="16" r="3.5" /><circle cx="18" cy="16" r="3.5" /><path d="M6 16 9.5 8H14l4 8M9.5 8 12 16M13 5h3" /></>,
  motorbike: <><circle cx="5.5" cy="16" r="3" /><circle cx="18.5" cy="16" r="3" /><path d="M5.5 16h5l3-6h3l2 6M12 10 9 7H6M15.5 7h3" /></>,
  van: <><path d="M2 17V8a1.5 1.5 0 0 1 1.5-1.5H14V17M14 10h4.5L22 13.5V17h-8" /><circle cx="7" cy="17.5" r="2" /><circle cx="17.5" cy="17.5" r="2" /></>,
  pin: <><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  home: <><path d="m3 11 9-7 9 7" /><path d="M5.5 9.5V20h13V9.5M10 20v-5h4v5" /></>,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-4 3.5-5.5 7-5.5s6.2 1.5 7 5.5" /></>,
  camera: <><path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
};
export function Icon({ name, size = 48, color = T.primary, stroke = 1.8, style }: { name: keyof typeof ICONS | string; size?: number; color?: string; stroke?: number; style?: CSSProperties }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={style}>{ICONS[name]}</svg>;
}

export function Glass({ children, style, radius = 28, tint = 0.55 }: { children?: ReactNode; style?: CSSProperties; radius?: number; tint?: number }) {
  return (
    <div style={{ borderRadius: radius, background: `linear-gradient(145deg, hsl(200 20% 16% / ${tint + 0.1}), hsl(200 20% 10% / ${tint}))`, border: '1.5px solid rgba(255,255,255,.12)', boxShadow: '0 24px 60px -18px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,255,255,.12)', backdropFilter: 'blur(14px)', ...style }}>{children}</div>
  );
}

/** the on-screen line of the storyboard: big Bangla text in the headline zone (top) */
export function Headline({ text, start, end, sub, size, y }: { text: string; start: number; end?: number; sub?: string; size?: number; y?: number }) {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const inP = prog(f, start, 14);
  const outP = end ? prog(f, end, 10, E.exit) : 0;
  const o = inP * (1 - outP);
  if (o <= 0.001) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: y ?? (v ? 200 : 64), display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, opacity: o, transform: `translateY(${(1 - inP) * 24 - outP * 14}px)`, filter: `blur(${(1 - inP) * 8}px)`, padding: '0 56px' }}>
      <div style={{ fontFamily: FONT, fontWeight: 600, fontSize: size ?? (v ? 92 : 84), lineHeight: 1.35, color: T.fg, textAlign: 'center', padding: '4px 40px 12px', borderRadius: 28, background: 'rgba(6,16,15,.5)', backdropFilter: 'blur(8px)', textShadow: '0 3px 18px rgba(0,0,0,.45)', border: '1.5px solid rgba(255,255,255,.08)' }}>
        {text}<div style={{ height: 6, borderRadius: 4, marginTop: 2, background: `linear-gradient(90deg, ${T.primary}, ${T.accent})`, transform: `scaleX(${prog(f, start + 6, 18)})`, transformOrigin: 'left' }} />
      </div>
      {sub && <div style={{ fontFamily: FONT, fontWeight: 400, fontSize: v ? 44 : 40, color: T.mutedFg }}>{sub}</div>}
    </div>
  );
}

export function Chip({ text, icon, start, y, x, color = T.primary }: { text: string; icon?: string; start: number; y?: number; x?: CSSProperties; color?: string }) {
  const f = useCurrentFrame();
  const p = prog(f, start, 14);
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 14, fontFamily: FONT, fontWeight: 600, fontSize: 42, color: T.fg, whiteSpace: 'nowrap', padding: '8px 30px 12px', borderRadius: 999, background: 'hsl(200 20% 12% / .8)', border: `2px solid ${color}`, boxShadow: `0 0 40px -6px ${color}`, opacity: p, transform: `translateY(${(1 - p) * 26}px) scale(${0.9 + p * 0.1})`, ...x }}>
      {icon && <Icon name={icon} size={40} color={color} />}{text}
    </div>
  );
}

/** the amber paper price tag of the site (`.price-tag`), without any number: just the taka sign, or a check once sold */
export function PriceTag({ x, y, s = 1, rot = 0, sold = 0, scale = 1 }: { x: number; y: number; s?: number; rot?: number; sold?: number; scale?: number }) {
  const col = sold > 0.5 ? T.success : T.accent;
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${s * scale})`}>
      <path d="M0 30 L26 0 H132 Q140 0 140 8 V52 Q140 60 132 60 H26Z" fill={col} />
      <circle cx="24" cy="30" r="7" fill="#0f1619" opacity=".85" />
      {sold > 0.5 ? <path d="M68 32 l14 14 l28 -30" stroke="#06241a" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" fill="none" /> : <text x="84" y="46" textAnchor="middle" fontFamily={FONT} fontWeight="600" fontSize="44" fill={T.accentFg}>৳</text>}
    </g>
  );
}

export function Cursor({ x, y, press = 0, scale = 1 }: { x: number; y: number; press?: number; scale?: number }) {
  return (
    <svg width={56 * scale} height={56 * scale} viewBox="0 0 28 28" style={{ position: 'absolute', left: x - 3, top: y - 2, transform: `scale(${1 - press * 0.12})`, filter: 'drop-shadow(0 4px 6px rgba(0,0,0,.55))', pointerEvents: 'none', zIndex: 20 }}>
      <path d="M4 2 L4 21 L9 16.5 L12.5 24 L16 22.5 L12.6 15.2 L19.5 15 Z" fill="#fff" stroke="#10181b" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
export function Ripple({ x, y, start, color = T.primary, r = 90 }: { x: number; y: number; start: number; color?: string; r?: number }) {
  const f = useCurrentFrame();
  const p = prog(f, start, 18, E.standard);
  if (p <= 0 || p >= 1) return null;
  return <div style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%', border: `4px solid ${color}`, opacity: 1 - p, transform: `scale(${0.2 + p * 0.8})`, pointerEvents: 'none', zIndex: 19 }} />;
}

/** a flat parcel (brown box with tape) centred on (0,0) */
export function Parcel({ s = 1, glow = 0 }: { s?: number; glow?: number }) {
  return (
    <g transform={`scale(${s})`}>
      {glow > 0 && <circle r="90" fill={T.accent} opacity={0.25 * glow} />}
      <path d="M-46 -22 L0 -44 L46 -22 L46 28 L0 50 L-46 28Z" fill="#c98f55" />
      <path d="M-46 -22 L0 0 L46 -22 L0 -44Z" fill="#e1ac72" />
      <path d="M0 0 V50 L-46 28 V-22Z" fill="#b57a42" />
      <path d="M-16 -33 L30 -11 L30 8 L-16 -14Z" fill="#f4e9d2" opacity=".9" />
      <path d="M0 0 V50" stroke="#8a5a2e" strokeWidth="2" />
    </g>
  );
}

/** a phone, 330x660, centred on (0,0) (children drawn in screen coordinates 0..300 x 0..620) */
export function Phone({ children, glow = T.primary }: { children?: ReactNode; glow?: string }) {
  return (
    <div style={{ position: 'relative', width: 330, height: 660 }}>
      <div style={{ position: 'absolute', inset: 0, borderRadius: 56, background: '#0a0f12', border: '3px solid #2d383d', boxShadow: `0 40px 90px -20px rgba(0,0,0,.8), 0 0 90px -30px ${glow}` }} />
      <div style={{ position: 'absolute', left: 15, top: 15, width: 300, height: 630, borderRadius: 42, overflow: 'hidden', background: T.bg }}>{children}</div>
      <div style={{ position: 'absolute', left: 125, top: 24, width: 80, height: 22, borderRadius: 12, background: '#05080a' }} />
    </div>
  );
}

/** result card made of shapes only: icon tile, two text bars, a price-tag shape. No names, prices or ratings. */
export function ShapeCard({ icon, hue = T.primary, w = 300 }: { icon: string; hue?: string; w?: number }) {
  return (
    <div style={{ width: w, borderRadius: 22, background: T.card, border: `1.5px solid ${T.border}`, overflow: 'hidden', boxShadow: '0 30px 60px -20px rgba(0,0,0,.7)' }}>
      <div style={{ height: w * 0.62, background: `linear-gradient(145deg, ${T.muted}, hsl(200 18% 14%))`, display: 'grid', placeItems: 'center' }}><Icon name={icon} size={w * 0.3} color={hue} stroke={1.4} /></div>
      <div style={{ padding: '18px 20px 22px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <svg width="100" height="34" viewBox="0 0 140 60"><path d="M0 30 L26 0 H132 Q140 0 140 8 V52 Q140 60 132 60 H26Z" fill={T.accent} /><circle cx="24" cy="30" r="7" fill={T.card} /><text x="84" y="46" textAnchor="middle" fontFamily={FONT} fontWeight="600" fontSize="44" fill={T.accentFg}>৳</text></svg>
        <div style={{ height: 14, width: '86%', borderRadius: 8, background: T.border }} /><div style={{ height: 12, width: '58%', borderRadius: 8, background: T.muted }} />
      </div>
    </div>
  );
}

export const tilt = (cx: number, cy: number, px: number, py: number, k = 0.04) => ({ rx: Math.max(-12, Math.min(12, -(py - cy) * k)), ry: Math.max(-12, Math.min(12, (px - cx) * k)) });
export { mix };
