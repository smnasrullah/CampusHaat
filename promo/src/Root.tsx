import { Composition } from 'remotion';
import { Fonts } from './components/Fonts';
import { Part1 } from './Part1';
import { Part2 } from './Part2';
import tl from './timeline.json';

export interface PartProps { subtitles: boolean; siteUrl: string; [k: string]: unknown }
const defaults: PartProps = { subtitles: true, siteUrl: 'campushaat.vercel.app' };
const W1 = (p: PartProps) => <Fonts><Part1 {...p} /></Fonts>;
const W2 = (p: PartProps) => <Fonts><Part2 {...p} /></Fonts>;

/** Laid out at 1920x1080 / 1080x1920; render with --scale=2 for 3840x2160 / 2160x3840. */
export function Root() {
  const common = { fps: tl.fps, durationInFrames: tl.frames, defaultProps: defaults };
  return (
    <>
      <Composition id="Part1" component={W1} width={1920} height={1080} {...common} />
      <Composition id="Part2" component={W2} width={1920} height={1080} {...common} />
      <Composition id="Part1-9x16" component={W1} width={1080} height={1920} {...common} />
      <Composition id="Part2-9x16" component={W2} width={1080} height={1920} {...common} />
    </>
  );
}
