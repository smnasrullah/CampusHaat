import { useId } from 'react';
import { FONT, T } from '../theme';

/** The Arcade mark, same geometry as frontend/src/components/brand/Logo.tsx (three canopy arches, the middle one amber).
 *  `draw` 0..1 strokes the arches in before they fill. */
export function ArcadeMark({ size = 160, draw = 1, fillAlpha = 1, inverse = false }: { size?: number; draw?: number; fillAlpha?: number; inverse?: boolean }) {
  const id = 'arc' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const col = inverse ? T.primaryFg : T.primary;
  const len = 160;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden>
      <defs>
        <mask id={`${id}-ring`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="#fff" />
          <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="#000" stroke="#000" strokeWidth="3" />
        </mask>
        <mask id={`${id}-door`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="#fff" />
          <path d="M26 54V36a6 6 0 0 1 12 0v18Z" fill="#000" />
        </mask>
      </defs>
      <g mask={`url(#${id}-ring)`}>
        <g fill={col} fillOpacity={fillAlpha}>
          <path d="M6 54V36a12 12 0 0 1 24 0v18Z" />
          <path d="M34 54V36a12 12 0 0 1 24 0v18Z" />
        </g>
        {draw < 1 && (
          <g fill="none" stroke={col} strokeWidth="1.2" strokeDasharray={len} strokeDashoffset={len * (1 - draw)}>
            <path d="M6 54V36a12 12 0 0 1 24 0v18Z" /><path d="M34 54V36a12 12 0 0 1 24 0v18Z" />
          </g>
        )}
      </g>
      <g mask={`url(#${id}-door)`}>
        <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill={T.accent} fillOpacity={fillAlpha} />
        {draw < 1 && <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="none" stroke={T.accent} strokeWidth="1.2" strokeDasharray={len} strokeDashoffset={len * (1 - draw)} />}
      </g>
    </svg>
  );
}

/** mark + "CampusHaat" over "ক্যাম্পাসহাট", like the header lockup of the site */
export function LogoLockup({ size = 160, draw = 1, fillAlpha = 1, textOpacity = 1, align = 'row', color = T.fg }: { size?: number; draw?: number; fillAlpha?: number; textOpacity?: number; align?: 'row' | 'column'; color?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: align, alignItems: 'center', gap: size * 0.16 }}>
      <ArcadeMark size={size} draw={draw} fillAlpha={fillAlpha} />
      <div style={{ opacity: textOpacity, display: 'flex', flexDirection: 'column', alignItems: align === 'row' ? 'flex-start' : 'center', lineHeight: 1 }}>
        <span style={{ fontFamily: FONT, fontWeight: 600, fontSize: size * 0.46, letterSpacing: '-0.03em', color }}>CampusHaat</span>
        <span style={{ fontFamily: FONT, fontWeight: 600, fontSize: size * 0.27, marginTop: size * 0.07, color: T.mutedFg }}>ক্যাম্পাসহাট</span>
      </div>
    </div>
  );
}
