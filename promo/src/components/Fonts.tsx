import { useEffect, useState } from 'react';
import { continueRender, delayRender, staticFile } from 'remotion';

const faces: [string, number, string, string][] = [
  ['Hind Siliguri', 400, 'hind-siliguri-bengali-400-normal.woff2', 'U+0980-09FF,U+200C-200D,U+25CC'],
  ['Hind Siliguri', 600, 'hind-siliguri-bengali-600-normal.woff2', 'U+0980-09FF,U+200C-200D,U+25CC'],
  ['Hind Siliguri', 400, 'hind-siliguri-latin-400-normal.woff2', 'U+0000-00FF,U+2000-206F,U+20AC,U+2122'],
  ['Hind Siliguri', 600, 'hind-siliguri-latin-600-normal.woff2', 'U+0000-00FF,U+2000-206F,U+20AC,U+2122'],
  ['Inter', 400, 'inter-latin-400-normal.woff2', 'U+0000-00FF,U+2000-206F'],
  ['Inter', 600, 'inter-latin-600-normal.woff2', 'U+0000-00FF,U+2000-206F'],
];

/** Loads the same two families as the site (Hind Siliguri for Bangla, Inter for Latin) and holds the render until they are ready. */
export function Fonts({ children }: { children: React.ReactNode }) {
  const [handle] = useState(() => delayRender('fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    Promise.all(faces.map(([family, weight, file, range]) => {
      const f = new FontFace(family, `url(${staticFile('fonts/' + file)}) format('woff2')`, { weight: String(weight), unicodeRange: range });
      return f.load().then((l) => document.fonts.add(l));
    })).then(() => { setReady(true); continueRender(handle); }).catch((e) => { console.error(e); continueRender(handle); });
  }, [handle]);
  return <>{ready ? children : null}</>;
}
