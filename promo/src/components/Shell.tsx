import { AbsoluteFill, Sequence, useCurrentFrame } from 'remotion';
import { E, prog } from '../lib';
import { Subtitle, SubCue } from './Subtitle';
import { T } from '../theme';

export type WipeKind = 'page' | 'slide' | 'fade' | 'zoom';
export interface SceneDef { id: string; from: number; to: number; wipe?: number }
export interface SceneImpl { Comp: React.ComponentType; wipe?: WipeKind }

/** wraps the entering scene: its first `frames` frames reveal it over the previous scene */
function Wipe({ kind, frames, children }: { kind: WipeKind; frames: number; children: React.ReactNode }) {
  const f = useCurrentFrame();
  const p = prog(f, 0, frames, E.inOut);
  if (frames <= 0 || p >= 1) return <AbsoluteFill>{children}</AbsoluteFill>;
  if (kind === 'page') {
    const edge = (1 - p) * 100;
    return (
      <>
        <AbsoluteFill style={{ clipPath: `polygon(${edge}% 0, 100% 0, 100% 100%, ${edge}% 100%)` }}>{children}</AbsoluteFill>
        {/* the curl of the turning page: paper back + soft shadow */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${edge}%`, width: '9%', transform: 'translateX(-100%)', background: 'linear-gradient(to right, rgba(20,12,4,0) 0%, rgba(20,12,4,.35) 55%, #f3ead6 56%, #fffaf0 82%, #e8dcc2 100%)', opacity: 1 - p * 0.3 }} />
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${edge}%`, width: '5%', background: 'linear-gradient(to right, rgba(0,0,0,.35), rgba(0,0,0,0))' }} />
      </>
    );
  }
  if (kind === 'slide') return <AbsoluteFill style={{ transform: `translateX(${(1 - p) * 100}%)`, boxShadow: '-40px 0 80px rgba(0,0,0,.45)' }}>{children}</AbsoluteFill>;
  if (kind === 'zoom') return <AbsoluteFill style={{ opacity: p, transform: `scale(${1 + (1 - p) * 0.25})` }}>{children}</AbsoluteFill>;
  return <AbsoluteFill style={{ opacity: p }}>{children}</AbsoluteFill>;
}

export function PartShell({ scenes, impl, total, subs, subtitles, bg = T.deep0 }: { scenes: SceneDef[]; impl: Record<string, SceneImpl>; total: number; subs: SubCue[]; subtitles: boolean; bg?: string }) {
  return (
    <AbsoluteFill style={{ background: bg, overflow: 'hidden' }}>
      {scenes.map((sc, i) => {
        const next = scenes[i + 1];
        const end = next ? next.from + (next.wipe ?? 0) : total;
        const { Comp, wipe = 'fade' } = impl[sc.id];
        return (
          <Sequence key={sc.id} from={sc.from} durationInFrames={end - sc.from} layout="none">
            <Wipe kind={wipe} frames={sc.wipe ?? 0}><Sequence from={0} layout="none"><AbsoluteFill><Comp /></AbsoluteFill></Sequence></Wipe>
          </Sequence>
        );
      })}
      {subtitles && <Subtitle cues={subs} />}
    </AbsoluteFill>
  );
}
