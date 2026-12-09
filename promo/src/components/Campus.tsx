import { useId } from 'react';
import { useCurrentFrame } from 'remotion';
import { T } from '../theme';
import { rnd } from '../lib';

export type Mood = 'golden' | 'dusk' | 'night';

const SKY: Record<Mood, [number, string][]> = {
  golden: [[0, '#10302f'], [0.42, '#2f6657'], [0.72, '#d9a04c'], [1, '#f4cd83']],
  dusk: [[0, '#0b222b'], [0.45, '#27495a'], [0.78, '#c7794d'], [1, '#e9a566']],
  night: [[0, '#040d15'], [0.5, '#0a2230'], [1, '#14404a']],
};
const WINDOW: Record<Mood, string> = { golden: '#f6cf85', dusk: '#f2b865', night: '#ffd47e' };
const TINT: Record<Mood, { c: string; o: number }> = { golden: { c: '#000', o: 0 }, dusk: { c: '#140a2a', o: 0.28 }, night: { c: '#020a16', o: 0.58 } };

function Tree({ x, y, s = 1, tone = 0 }: { x: number; y: number; s?: number; tone?: number }) {
  const g1 = tone ? '#1d5a42' : '#276b4c', g2 = tone ? '#256f50' : '#2f8059', g3 = '#3a9468';
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-14 0 L-9 -150 L9 -150 L14 0 Z" fill="#5a3a2a" />
      <circle cx="-70" cy="-190" r="70" fill={g1} /><circle cx="68" cy="-196" r="74" fill={g1} />
      <circle cx="0" cy="-250" r="88" fill={g2} /><circle cx="-34" cy="-170" r="68" fill={g2} /><circle cx="44" cy="-158" r="62" fill={g2} />
      <circle cx="-22" cy="-280" r="44" fill={g3} opacity=".55" />
    </g>
  );
}

export function Rickshaw({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="6" rx="120" ry="10" fill="#000" opacity=".2" />
      {[-70, 80].map((cx) => (
        <g key={cx}><circle cx={cx} cy="-34" r="34" fill="none" stroke="#1b2224" strokeWidth="6" />
          {[0, 45, 90, 135].map((a) => <line key={a} x1={cx - 32 * Math.cos((a * Math.PI) / 180)} y1={-34 - 32 * Math.sin((a * Math.PI) / 180)} x2={cx + 32 * Math.cos((a * Math.PI) / 180)} y2={-34 + 32 * Math.sin((a * Math.PI) / 180)} stroke="#cfd6d6" strokeWidth="1.5" />)}
          <circle cx={cx} cy="-34" r="5" fill="#cfd6d6" /></g>
      ))}
      <path d="M-70 -34 L-30 -78 L40 -78 L80 -34" fill="none" stroke="#1b2224" strokeWidth="6" strokeLinejoin="round" />
      <rect x="-26" y="-112" width="86" height="40" rx="10" fill="#d1493f" />
      <path d="M-34 -112 Q-34 -176 34 -176 Q100 -176 100 -112 Z" fill={T.accent} />
      <path d="M-34 -112 Q-34 -176 8 -176 L8 -112 Z" fill="#d1493f" opacity=".9" />
      <path d="M26 -112 Q26 -176 52 -176 L52 -112 Z" fill="#d1493f" opacity=".9" />
      <path d="M-100 -96 L-70 -76" stroke="#1b2224" strokeWidth="5" strokeLinecap="round" />
    </g>
  );
}

function TeaStall({ x, y, s = 1, frame }: { x: number; y: number; s?: number; frame: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-80" y="-120" width="160" height="120" fill="#6d4630" />
      <rect x="-70" y="-100" width="140" height="62" rx="6" fill="#2a1d17" />
      <rect x="-90" y="-52" width="180" height="14" rx="4" fill="#8c5a3b" />
      <rect x="-100" y="-132" width="200" height="16" fill={T.primary} />
      {[-96, -64, -32, 0, 32, 64].map((px, i) => <path key={px} d={`M${px} -116 q16 24 32 0`} fill={i % 2 ? T.primary : '#f0e6d6'} />)}
      <rect x="-30" y="-92" width="22" height="30" rx="4" fill="#b8c4cc" /><path d="M-8 -84 h8 v14 h-8" fill="none" stroke="#b8c4cc" strokeWidth="4" />
      {[0, 1, 2].map((i) => {
        const p = ((frame * 0.9 + i * 14) % 42) / 42;
        return <circle key={i} cx={-19 + Math.sin(p * 6 + i) * 6} cy={-100 - p * 44} r={4 + p * 6} fill="#fff" opacity={(1 - p) * 0.35} />;
      })}
    </g>
  );
}

function Lamp({ x, y, on, frame }: { x: number; y: number; on: boolean; frame: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-4" y="-170" width="8" height="170" fill="#1d2b2c" />
      <circle cx="0" cy="-178" r="13" fill={on ? '#ffe3a0' : '#cfd6d6'} />
      {on && <circle cx="0" cy="-178" r={90 + Math.sin(frame / 20 + x) * 3} fill="url(#lampglow)" />}
    </g>
  );
}

/** Stylised Bangladeshi campus: red-brick arcade building with a clock tower, steps, field, trees, a rickshaw and a tea stall.
 *  `zoom`/`focus` dolly into a point; layers move at different speeds for parallax. */
export function Campus({ mood = 'golden', zoom = 1, focus = { x: 960, y: 720 }, pan = 0, children }: { mood?: Mood; zoom?: number; focus?: { x: number; y: number }; pan?: number; children?: React.ReactNode }) {
  const frame = useCurrentFrame();
  const id = 'cp' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const night = mood === 'night';
  const lights = mood !== 'golden';
  const win = WINDOW[mood];
  const z = (k: number) => 1 + (zoom - 1) * k; // layer zoom factor (far layers move less)
  const layer = (k: number) => `translate(${focus.x} ${focus.y}) scale(${z(k)}) translate(${-focus.x + pan * k} ${-focus.y})`;
  const tint = TINT[mood];
  const wing = (x0: number) => Array.from({ length: 6 }, (_, i) => x0 + 26 + i * 82);
  return (
    <svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">{SKY[mood].map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}</linearGradient>
        <radialGradient id={`${id}-sun`}><stop offset="0" stopColor="#fff2c4" stopOpacity="0.95" /><stop offset="0.25" stopColor="#ffd68a" stopOpacity="0.55" /><stop offset="1" stopColor="#ffb347" stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}-field`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2e7a52" /><stop offset="1" stopColor="#164836" /></linearGradient>
        <linearGradient id={`${id}-path`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d9ccaa" /><stop offset="1" stopColor="#b3a381" /></linearGradient>
        <linearGradient id={`${id}-ray`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff0c0" stopOpacity="0.5" /><stop offset="1" stopColor="#fff0c0" stopOpacity="0" /></linearGradient>
        <radialGradient id="lampglow"><stop offset="0" stopColor="#ffd98a" stopOpacity="0.55" /><stop offset="1" stopColor="#ffd98a" stopOpacity="0" /></radialGradient>
        <radialGradient id={`${id}-vig`} cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.45" /></radialGradient>
        <pattern id={`${id}-brick`} width="24" height="12" patternUnits="userSpaceOnUse">
          <rect width="24" height="12" fill={T.brick} /><path d="M0 6H24M12 0V6M0 6V12" stroke={T.brickDark} strokeWidth="1.2" opacity=".6" fill="none" />
        </pattern>
      </defs>

      {/* sky */}
      <g transform={layer(0.15)}>
        <rect x="-400" y="-300" width="2720" height="1300" fill={`url(#${id}-sky)`} />
        {night ? (
          <>
            {Array.from({ length: 70 }, (_, i) => <circle key={i} cx={rnd('sx' + i) * 1920} cy={rnd('sy' + i) * 420} r={0.8 + rnd('sr' + i) * 1.8} fill="#fff" opacity={0.35 + 0.5 * Math.abs(Math.sin(frame / 25 + i))} />)}
            <circle cx="1480" cy="210" r="58" fill="#f4efdc" /><circle cx="1500" cy="196" r="52" fill="#0a2230" opacity=".12" />
          </>
        ) : (
          <>
            <circle cx="1450" cy="560" r="460" fill={`url(#${id}-sun)`} />
            <circle cx="1450" cy="560" r="78" fill="#fff0bd" />
            {mood === 'golden' && [0, 1, 2, 3].map((i) => <polygon key={i} points={`1450,560 ${1100 - i * 220},1080 ${1250 - i * 220},1080`} fill={`url(#${id}-ray)`} opacity={0.16 + 0.05 * Math.sin(frame / 40 + i)} style={{ mixBlendMode: 'screen' }} />)}
          </>
        )}
        {[0, 1, 2].map((i) => <ellipse key={i} cx={300 + i * 620 + ((frame * 0.15 + i * 90) % 200)} cy={150 + i * 60} rx={150} ry={26} fill="#fff" opacity={night ? 0.04 : 0.12} />)}
      </g>

      {/* far tree line */}
      <g transform={layer(0.4)}>
        <path d="M-200 700 Q-100 600 0 640 Q80 560 180 630 Q260 580 360 640 L360 720 L-200 720Z" fill="#1c4a3c" />
        <path d="M1500 720 L1500 640 Q1580 570 1680 630 Q1760 560 1860 620 Q1960 580 2100 650 L2100 720Z" fill="#1c4a3c" />
      </g>

      {/* the building */}
      <g transform={layer(0.6)}>
        {[[380, 900], [1020, 1540]].map(([a, b]) => (
          <g key={a}>
            <rect x={a} y="520" width={b - a} height="180" fill={`url(#${id}-brick)`} />
            <rect x={a - 8} y="506" width={b - a + 16} height="16" fill={T.trim} /><rect x={a - 8} y="598" width={b - a + 16} height="6" fill={T.trim} opacity=".8" />
            {wing(a).map((x) => (
              <g key={x}><path d={`M${x} 650 V586 a20 20 0 0 1 40 0 V650Z`} fill={win} /><path d={`M${x} 650 V586 a20 20 0 0 1 40 0 V650Z`} fill="none" stroke={T.trim} strokeWidth="4" />
                <path d={`M${x + 20} 566 V650M${x} 614 H${x + 40}`} stroke={T.brickDark} strokeWidth="2.5" opacity=".7" /></g>
            ))}
          </g>
        ))}
        <rect x="840" y="440" width="240" height="260" fill={`url(#${id}-brick)`} />
        <rect x="830" y="426" width="260" height="16" fill={T.trim} />
        <rect x="900" y="300" width="120" height="130" fill={`url(#${id}-brick)`} />
        <rect x="892" y="290" width="136" height="14" fill={T.trim} />
        <polygon points="890,292 960,206 1030,292" fill="#2b4a45" />
        <circle cx="960" cy="356" r="30" fill={T.trim} /><circle cx="960" cy="356" r="24" fill="#f9f4e8" />
        <path d="M960 356 V338 M960 356 L972 362" stroke="#1b2224" strokeWidth="3" strokeLinecap="round" />
        <path d="M908 700 V574 a52 52 0 0 1 104 0 V700Z" fill="#17302d" stroke={T.trim} strokeWidth="6" />
        <path d="M916 700 V590 a44 44 0 0 1 88 0 V700Z" fill={win} opacity={lights ? 0.9 : 0.55} />
        {[0, 1, 2].map((i) => <rect key={i} x={830 - i * 20} y={700 + i * 16} width={260 + i * 40} height="16" fill={['#e6dcc6', '#d6cab2', '#c8bba2'][i]} />)}
      </g>

      {/* ground */}
      <g transform={layer(1)}>
        <rect x="-600" y="748" width="3120" height="900" fill={`url(#${id}-field)`} />
        <polygon points="826,748 1094,748 1560,1180 360,1180" fill={`url(#${id}-path)`} />
        <TeaStall x={560} y={850} s={0.8} frame={frame} />
        <Rickshaw x={1340} y={930} s={0.7} />
        <Lamp x={650} y={800} on={lights} frame={frame} /><Lamp x={1270} y={800} on={lights} frame={frame} />
        <Tree x={170} y={900} s={1.5} tone={1} /><Tree x={1760} y={880} s={1.35} />
        {children}
        <Tree x={-60} y={1010} s={1.9} /><Tree x={1990} y={1010} s={1.9} tone={1} />
      </g>

      <rect width="1920" height="1080" fill={tint.c} opacity={tint.o} />
      {night && [[650, 800], [1270, 800]].map(([x, y]) => <circle key={x} cx={x} cy={y - 178} r={110} fill="url(#lampglow)" opacity=".9" />)}
      <rect width="1920" height="1080" fill={`url(#${id}-vig)`} />
    </svg>
  );
}

/** floating dust / light motes, deterministic per frame */
export function Motes({ count = 40, color = '#ffe3a0', seed = 'm', speed = 1, opacity = 0.7 }: { count?: number; color?: string; seed?: string; speed?: number; opacity?: number }) {
  const frame = useCurrentFrame();
  return (
    <svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
      {Array.from({ length: count }, (_, i) => {
        const x0 = rnd(seed + 'x' + i) * 1920, y0 = rnd(seed + 'y' + i) * 1080, r = 1.5 + rnd(seed + 'r' + i) * 3.5, sp = (0.2 + rnd(seed + 's' + i) * 0.6) * speed;
        const x = (x0 + Math.sin(frame / 38 + i) * 24 + frame * sp * 0.4) % 1980, y = (y0 - frame * sp * 0.9 + 1080 * 4) % 1080;
        return <circle key={i} cx={x} cy={y} r={r} fill={color} opacity={opacity * (0.25 + 0.75 * Math.abs(Math.sin(frame / 22 + i * 1.7)))} />;
      })}
    </svg>
  );
}
