// node scripts/render.mjs [Part1,Part2,Part1-9x16,Part2-9x16] [--clean]
// Renders silent 4K masters (scale 2 of the 1920x1080 / 1080x1920 layouts) to out/<id>.silent.mp4. `mix.mjs` adds the audio.
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const clean = args.includes('--clean');
const ids = (args.find((a) => !a.startsWith('--')) ?? 'Part1,Part2,Part1-9x16,Part2-9x16').split(',');
const siteUrl = process.env.PROMO_SITE_URL ?? 'campushaat.vercel.app';
const serveUrl = await bundle({ entryPoint: path.join(root, 'src/index.ts'), publicDir: path.join(root, 'public') });
fs.mkdirSync(path.join(root, 'out'), { recursive: true });
for (const id of ids) {
  const inputProps = { subtitles: !clean, siteUrl };
  const composition = await selectComposition({ serveUrl, id, inputProps });
  const outputLocation = path.join(root, 'out', `${id}${clean ? '.clean' : ''}.silent.mp4`);
  let last = -1;
  await renderMedia({ composition, serveUrl, outputLocation, inputProps, codec: 'h264', crf: 18, pixelFormat: 'yuv420p', scale: 2, imageFormat: 'jpeg', jpegQuality: 96, muted: true, concurrency: 4,
    onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== last) { last = p; console.log(id, `${p * 10}%`); } } });
  console.log('rendered', outputLocation);
}
