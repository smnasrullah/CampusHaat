import { PartShell, SceneImpl } from './components/Shell';
import { Worry, Gear, Site, BuySell, Market } from './scenes/part1';
import tl from './timeline.json';
import type { PartProps } from './Root';

const impl: Record<string, SceneImpl> = {
  worry: { Comp: Worry },
  gear: { Comp: Gear, wipe: 'page' },
  site: { Comp: Site, wipe: 'zoom' },
  buysell: { Comp: BuySell, wipe: 'slide' },
  market: { Comp: Market, wipe: 'fade' },
};

export function Part1({ subtitles }: PartProps) {
  return <PartShell scenes={tl.part1.scenes} impl={impl} total={tl.frames} subs={tl.part1.subs} subtitles={subtitles} />;
}
