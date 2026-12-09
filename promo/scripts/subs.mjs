// Writes subs/partN.bn.srt and subs/partN.en.srt from src/timeline.json (cue times follow the script's time marks;
// re-time them after the real voice-over exists, then re-render so the burned-in subtitles match).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tl = JSON.parse(fs.readFileSync(path.join(root, 'src/timeline.json'), 'utf8'));
const ts = (s) => { const ms = Math.round(s * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
fs.mkdirSync(path.join(root, 'subs'), { recursive: true });
for (const part of ['part1', 'part2']) for (const lang of ['bn', 'en']) {
  const out = tl[part].subs.map((c, i) => `${i + 1}\n${ts(c.s)} --> ${ts(c.e)}\n${c[lang]}\n`).join('\n');
  fs.writeFileSync(path.join(root, 'subs', `${part}.${lang}.srt`), '﻿' + out, 'utf8');
}
console.log('subs written');
