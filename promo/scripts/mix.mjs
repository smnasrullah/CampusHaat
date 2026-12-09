// node scripts/mix.mjs [part1,part2,part1-9x16,part2-9x16] [--clean]
// Muxes audio into out/<Id>.silent.mp4 -> out/<name>.mp4: music bed (original, audio/generated) + sfx, ducked under the
// voice-over when audio/voice_part1.mp3 / voice_part2.mp3 exist, two-pass loudnorm to -14 LUFS / -1 dBTP, exactly 20.0 s.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), clean = args.includes('--clean');
const items = [['Part1', 'part1'], ['Part2', 'part2'], ['Part1-9x16', 'part1'], ['Part2-9x16', 'part2']];
const sel = args.find((a) => !a.startsWith('--'))?.split(',');
const A = (f) => path.join(root, 'audio', f);
for (const [id, part] of items) {
  if (sel && !sel.includes(id)) continue;
  const video = path.join(root, 'out', `${id}${clean ? '.clean' : ''}.silent.mp4`);
  if (!fs.existsSync(video)) { console.log('skip (not rendered):', id); continue; }
  const voice = [A(`voice_${part}.mp3`), A(`voice_${part}.wav`)].find((p) => fs.existsSync(p));
  const inputs = ['-i', video, '-i', A(`generated/music-${part}.wav`), '-i', A(`generated/sfx-${part}.wav`)];
  let graph;
  if (voice) {
    inputs.push('-i', voice);
    graph = `[3:a]aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=20,asplit=2[v][vk];[1:a]volume=1.0[m0];[m0][vk]sidechaincompress=threshold=0.02:ratio=14:attack=20:release=350:makeup=1[md];[md]volume=0.7[m];[2:a]volume=0.7[s];[v][m][s]amix=inputs=3:normalize=0:duration=longest[mx]`;
  } else {
    graph = `[1:a]volume=0.8[m];[2:a]volume=0.7[s];[m][s]amix=inputs=2:normalize=0:duration=longest[mx]`;
  }
  const LN = 'I=-14:TP=-1:LRA=11';
  const measure = spawnSync('ffmpeg', ['-hide_banner', '-y', ...inputs, '-filter_complex', `${graph};[mx]loudnorm=${LN}:print_format=json[o]`, '-map', '[o]', '-t', '20', '-f', 'null', '-'], { encoding: 'utf8' });
  const j = JSON.parse(measure.stderr.slice(measure.stderr.lastIndexOf('{'), measure.stderr.lastIndexOf('}') + 1));
  const lin = `loudnorm=${LN}:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true,alimiter=limit=0.89,apad=whole_dur=20,atrim=0:20`;
  const out = path.join(root, 'out', `${id}${clean ? '.clean' : ''}.mp4`);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', `${graph};[mx]${lin}[o]`, '-map', '0:v', '-map', '[o]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-t', '20', '-movflags', '+faststart', out]);
  console.log(`${id}: ${voice ? 'with voice-over' : 'music + sfx only (no voice file found)'} -> ${out} (input ${j.input_i} LUFS)`);
}
