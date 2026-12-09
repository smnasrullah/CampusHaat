// Original, licence-free audio made in code: a ~102 BPM soft music bed and UI sound effects for each part.
// Output: audio/generated/music-partN.wav and sfx-partN.wav (48 kHz stereo, 20.0 s). Cue times come from src/timeline.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tl = JSON.parse(fs.readFileSync(path.join(root, 'src/timeline.json'), 'utf8'));
const SR = 48000, DUR = 20, N = SR * DUR, BPM = 102, BEAT = 60 / BPM;
const outDir = path.join(root, 'audio/generated'); fs.mkdirSync(outDir, { recursive: true });

let seed = 7; const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const buf = () => [new Float32Array(N), new Float32Array(N)];
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const env = (t, a, d) => (t < 0 ? 0 : Math.min(1, t / a) * Math.exp(-t / d));

/** add a mono voice function f(t) at `start` seconds for `dur`, panned (-1..1) */
function add(b, start, dur, gain, pan, f) {
  const i0 = Math.floor(start * SR), n = Math.floor(dur * SR);
  const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4), gr = gain * Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < n && i0 + i < N; i++) { if (i0 + i < 0) continue; const v = f(i / SR); b[0][i0 + i] += v * gl; b[1][i0 + i] += v * gr; }
}
const sine = (f, t) => Math.sin(2 * Math.PI * f * t);
const tri = (f, t) => (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * f * t));

/* ---------- music ---------- */
const CH = { Am: [57, 60, 64], F: [53, 57, 60], C: [48, 52, 55], G: [43, 47, 50], Dm: [50, 53, 57] };
const ROOT = { Am: 45, F: 41, C: 36, G: 43, Dm: 38 };
function music(progression, liftBar) {
  const b = buf(), bar = BEAT * 4;
  progression.forEach((name, bi) => {
    const t0 = bi * bar, notes = CH[name], full = bi >= liftBar;
    // pad: soft detuned triangles with a slow swell
    notes.forEach((m, k) => [-0.12, 0.12].forEach((det, d) => add(b, t0 - 0.05, bar + 0.5, (full ? 0.05 : 0.038), (k - 1) * 0.5 + (d ? 0.2 : -0.2), (t) => tri(hz(m + 12) * (1 + det * 0.004), t) * Math.min(1, t / 0.5) * Math.min(1, (bar + 0.5 - t) / 0.5))));
    // bass
    for (const beat of full ? [0, 1.5, 2, 3.5] : [0, 2]) add(b, t0 + beat * BEAT, BEAT * 1.4, 0.16, 0, (t) => (sine(hz(ROOT[name]), t) + 0.3 * sine(hz(ROOT[name] + 12), t)) * env(t, 0.008, 0.28));
    // pluck arpeggio (eighths)
    const pat = full ? [0, 1, 2, 1, 0, 2, 1, 2] : [0, 2, 1, 2];
    const step = full ? BEAT / 2 : BEAT;
    pat.forEach((ni, k) => { const m = notes[ni % 3] + 24; add(b, t0 + k * step, 0.7, full ? 0.075 : 0.05, ((k % 4) - 1.5) * 0.35, (t) => (tri(hz(m), t) + 0.35 * sine(hz(m) * 2, t)) * env(t, 0.004, 0.16)); });
    // soft kick on 1 and 3, brush hat on off-beats (full arrangement only)
    if (full) {
      for (const beat of [0, 2]) add(b, t0 + beat * BEAT, 0.3, 0.22, 0, (t) => sine(52 + 70 * Math.exp(-t * 28), t) * env(t, 0.002, 0.11));
      for (let e = 0; e < 4; e++) add(b, t0 + (e + 0.5) * BEAT, 0.08, 0.02, 0.3, (t) => rand() * env(t, 0.001, 0.02));
    }
  });
  // fade in, final decay, 0.3 s of silence at the end
  for (let i = 0; i < N; i++) { const t = i / SR; const g = Math.min(1, t / 0.4) * Math.min(1, Math.max(0, (DUR - 0.3 - t) / 1.2)); b[0][i] *= g; b[1][i] *= g; }
  return b;
}
/* ---------- sound effects ---------- */
const SFX = {
  whoosh: (b, t0) => { let lp = 0, lp2 = 0; add(b, t0 - 0.35, 0.9, 0.5, 0, (t) => { const k = Math.min(1, t / 0.5); const a = 0.02 + 0.5 * k * k * (1 - k) * 4; lp += (rand() - lp) * (0.04 + 0.3 * k); lp2 += (lp - lp2) * 0.5; return lp2 * 3 * a * Math.sin(Math.PI * Math.min(1, t / 0.9)); }); },
  pop: (b, t0) => add(b, t0, 0.2, 0.5, 0, (t) => sine(520 * Math.exp(-t * 14) + 180, t) * env(t, 0.002, 0.04)),
  click: (b, t0) => { add(b, t0, 0.08, 0.35, 0, (t) => rand() * env(t, 0.0005, 0.006)); add(b, t0, 0.15, 0.3, 0, (t) => sine(1800, t) * env(t, 0.001, 0.025)); },
  ding: (b, t0) => add(b, t0, 1.6, 0.4, 0, (t) => (sine(1318.5, t) + 0.4 * sine(2637, t) + 0.15 * sine(3951, t)) * env(t, 0.003, 0.45)),
  chime: (b, t0) => [880, 1318.5, 1760].forEach((f, i) => add(b, t0 + i * 0.09, 1.5, 0.3, (i - 1) * 0.5, (t) => (sine(f, t) + 0.3 * sine(f * 2.01, t)) * env(t, 0.003, 0.5))),
  lock: (b, t0) => { add(b, t0, 0.2, 0.4, 0, (t) => (sine(180, t) + rand() * 0.3) * env(t, 0.001, 0.03)); add(b, t0 + 0.14, 0.4, 0.35, 0, (t) => (sine(990, t) + 0.5 * sine(1485, t)) * env(t, 0.001, 0.09)); },
};
function wav(file, b) {
  const data = Buffer.alloc(N * 4);
  let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(b[0][i]), Math.abs(b[1][i]));
  const norm = peak > 0.89 ? 0.89 / peak : 1;
  for (let i = 0; i < N; i++) { data.writeInt16LE(Math.round(b[0][i] * norm * 32767), i * 4); data.writeInt16LE(Math.round(b[1][i] * norm * 32767), i * 4 + 2); }
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}
// Part 1: worried minor start, lift to major at 0:08 (bar 3.4 -> bar 4). Part 2: warmer from the start, resolves on C.
wav(path.join(outDir, 'music-part1.wav'), music(['Am', 'F', 'Am', 'F', 'C', 'G', 'Am', 'F', 'C'], 3.4));
wav(path.join(outDir, 'music-part2.wav'), music(['F', 'C', 'G', 'Am', 'F', 'C', 'G', 'C', 'C'], 0));
for (const part of ['part1', 'part2']) { const b = buf(); for (const c of tl[part].cues) SFX[c.k](b, c.t); wav(path.join(outDir, `sfx-${part}.wav`), b); }
console.log('wrote', fs.readdirSync(outDir).join(', '));
