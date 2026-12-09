// Bangla male voice-over (bn-BD-PradeepNeural via the `edge-tts` Python package; it sends the promo script text to Microsoft's TTS service).
// Each subtitle cue is synthesised alone and placed at its cue time, so voice and picture stay aligned.
// Usage: PROMO_TTS_PY=path/to/python node scripts/voice.mjs   (python needs `pip install edge-tts`; use a venv)
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tl = JSON.parse(fs.readFileSync(path.join(root, 'src/timeline.json'), 'utf8'));
const py = process.env.PROMO_TTS_PY ?? 'python';
const voice = process.env.PROMO_VOICE ?? 'bn-BD-PradeepNeural';
const rate = process.env.PROMO_RATE ?? '+4%', pitch = process.env.PROMO_PITCH ?? '-2Hz';
const dir = path.join(root, 'audio/voice-cues'); fs.mkdirSync(dir, { recursive: true });
const dur = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }));
const GAP = 0.14, END = 19.75, CAP = 1.15;
for (const part of ['part1', 'part2']) {
  const cues = tl[part].subs, clips = [];
  cues.forEach((c, i) => {
    const raw = path.join(dir, `${part}-${i}.mp3`);
    // "ক্যাম্পাসহাট" is said "ক্যাম্পাস-হাট": a hyphen keeps the two words apart
    const text = c.bn.replaceAll('ক্যাম্পাসহাট', 'ক্যাম্পাস-হাট');
    const key = crypto.createHash('sha1').update(`${voice}|${rate}|${pitch}|${text}`).digest('hex').slice(0, 10);
    const cached = path.join(dir, `${key}.mp3`);
    for (let attempt = 1; !(fs.existsSync(cached) && fs.statSync(cached).size > 1000); attempt++) {
      try { execFileSync(py, ['-m', 'edge_tts', '--voice', voice, `--rate=${rate}`, `--pitch=${pitch}`, '--text', text, '--write-media', cached], { stdio: 'pipe' }); }
      catch (e) { if (attempt >= 6) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500 * attempt); }
    }
    fs.copyFileSync(cached, raw);
    clips.push({ raw, d: dur(raw), anchor: c.s });
  });
  // place back to back: a line starts at its cue time or right after the previous line, never on top of it;
  // speed up (at most CAP) only if the last line would end after END
  let tempo = 1, placed;
  for (;;) {
    let t = 0; placed = clips.map((c) => { const start = Math.max(c.anchor, t); const len = c.d / tempo; t = start + len + GAP; return { start, len }; });
    if (placed.at(-1).start + placed.at(-1).len <= END || tempo >= CAP) break;
    tempo = Math.min(CAP, tempo + 0.01);
  }
  const over = placed.at(-1).start + placed.at(-1).len - END;
  console.log(`${part}: tempo ${tempo.toFixed(2)}, last line ends ${(placed.at(-1).start + placed.at(-1).len).toFixed(2)}s${over > 0 ? '  (OVER: shorten the text)' : ''}`);
  tl[part].subs.forEach((c, i) => { c.s = +placed[i].start.toFixed(2); c.e = +Math.min(19.95, placed[i].start + placed[i].len + 0.12).toFixed(2); });
  const inputs = clips.flatMap((c) => ['-i', c.raw]);
  const f = clips.map((c, i) => `[${i}:a]aformat=sample_rates=48000:channel_layouts=mono,atempo=${tempo.toFixed(4)},adelay=${Math.round(placed[i].start * 1000)}:all=1[a${i}]`).join(';');
  const mixIn = clips.map((_, i) => `[a${i}]`).join('');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', `${f};${mixIn}amix=inputs=${clips.length}:normalize=0,apad=whole_dur=20,atrim=0:20[o]`, '-map', '[o]', '-ar', '48000', '-b:a', '192k', path.join(root, 'audio', `voice_${part}.mp3`)]);
}
// subtitles follow the real voice timing
fs.writeFileSync(path.join(root, 'src/timeline.json'), JSON.stringify(tl, null, 2));
console.log('voice_part1.mp3, voice_part2.mp3 written to audio/; subtitle times in src/timeline.json updated');
