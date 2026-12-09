import { PartShell, SceneImpl } from './components/Shell';
import { Jobs, Courier, Trust, End, SiteUrl } from './scenes/part2';
import tl from './timeline.json';
import type { PartProps } from './Root';

const impl: Record<string, SceneImpl> = {
  jobs: { Comp: Jobs },
  courier: { Comp: Courier, wipe: 'slide' },
  trust: { Comp: Trust, wipe: 'zoom' },
  end: { Comp: End, wipe: 'fade' },
};

export function Part2({ subtitles, siteUrl }: PartProps) {
  return (
    <SiteUrl.Provider value={siteUrl}>
      <PartShell scenes={tl.part2.scenes} impl={impl} total={tl.frames} subs={tl.part2.subs} subtitles={subtitles} />
    </SiteUrl.Provider>
  );
}
