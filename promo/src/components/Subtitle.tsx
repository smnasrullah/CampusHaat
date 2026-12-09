import { useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT } from '../theme';
import { useLayout, prog } from '../lib';

export interface SubCue { s: number; e: number; bn: string; en: string }

/** Burned-in Bangla subtitle, bottom centre, inside the safe margins (more room at the bottom of 9:16 for the Reels/Shorts UI). */
export function Subtitle({ cues }: { cues: SubCue[] }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { v } = useLayout();
  const t = frame / fps;
  const cue = cues.find((c) => t >= c.s && t < c.e);
  if (!cue) return null;
  const inP = prog(frame, cue.s * fps, 5);
  const outP = 1 - prog(frame, cue.e * fps - 4, 4, (x) => x);
  const o = Math.min(inP, outP);
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: v ? 250 : 64, display: 'flex', justifyContent: 'center', padding: v ? '0 64px' : '0 160px', opacity: o, transform: `translateY(${(1 - inP) * 12}px)` }}>
      <div style={{ fontFamily: FONT, fontWeight: 600, fontSize: v ? 52 : 46, lineHeight: 1.45, color: '#fff', textAlign: 'center', padding: '6px 28px 10px', borderRadius: 18, background: 'rgba(6,16,15,0.62)', backdropFilter: 'blur(6px)', textShadow: '0 2px 8px rgba(0,0,0,.5)' }}>{cue.bn}</div>
    </div>
  );
}
