// Renders still frames to out/stills for a quick visual check: node scripts/stills.mjs Part1 0,60,120 [scale]
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [id = 'Part1', frames = '0', scale = '0.5', subs = 'true'] = process.argv.slice(2);
const serveUrl = await bundle({ entryPoint: path.join(root, 'src/index.ts'), publicDir: path.join(root, 'public') });
const inputProps = { subtitles: subs === 'true', siteUrl: '[ওয়েবসাইট লিঙ্ক]' };
const comp = await selectComposition({ serveUrl, id, inputProps });
fs.mkdirSync(path.join(root, 'out/stills'), { recursive: true });
for (const fr of frames.split(',').map(Number)) {
  const output = path.join(root, `out/stills/${id}-${String(fr).padStart(3, '0')}.png`);
  await renderStill({ composition: comp, serveUrl, output, frame: fr, scale: Number(scale), inputProps, imageFormat: 'png' });
  console.log(output);
}
