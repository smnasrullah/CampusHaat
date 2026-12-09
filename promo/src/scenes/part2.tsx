import { createContext, useContext } from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { Campus, Motes } from '../components/Campus';
import { Bust } from '../components/People';
import { ArcadeMark, LogoLockup } from '../components/Logo';
import { Chip, Cursor, Glass, Headline, Icon, Parcel, Phone, Ripple } from '../components/ui';
import { E, mix, polyAt, polyLength, prog, range, rnd, useLayout } from '../lib';
import { FONT, T } from '../theme';

export const SiteUrl = createContext('campushaat.vercel.app');
const bgGrad = `radial-gradient(1200px 800px at 50% 40%, ${T.deep1}, ${T.deep0} 70%)`;
const At = ({ x, y, s = 1, children, rot = 0, o = 1, z }: { x: number; y: number; s?: number; rot?: number; o?: number; z?: number; children: React.ReactNode }) => (
  <div style={{ position: 'absolute', left: x, top: y, transform: `translate(-50%,-50%) rotate(${rot}deg) scale(${s})`, opacity: o, zIndex: z }}>{children}</div>
);
const pop = (f: number, start: number, dur = 20) => Math.max(0, prog(f, start, dur, (t) => 1 - Math.pow(1 - t, 3) * Math.cos(t * 7)));
const bar = (w: number | string, h = 14, c: string = T.border) => <div style={{ height: h, width: w, borderRadius: h / 2, background: c }} />;

/* ---------------- 0:00-0:05  work: post a job, take a job ---------------- */
function Library({ pan, f }: { pan: number; f: number }) {
  const books = Array.from({ length: 34 }, (_, i) => ({ x: 1210 + (i % 17) * 40 + (i < 17 ? 0 : 0), row: i < 17 ? 0 : 1, h: 100 + rnd('bh' + i) * 50, c: ['#a5472f', '#2d6a8f', '#e2b04a', '#2a9d8f', '#6a4c93', '#c75d4d'][Math.floor(rnd('bc' + i) * 6)] }));
  return (
    <svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
      <defs>
        <linearGradient id="lib-wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1a2b2a" /><stop offset="1" stopColor="#0e1b1b" /></linearGradient>
        <linearGradient id="lib-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1c3d52" /><stop offset="0.6" stopColor="#c7794d" /><stop offset="1" stopColor="#e9a566" /></linearGradient>
        <radialGradient id="lib-lamp"><stop offset="0" stopColor="#ffd98a" stopOpacity="0.5" /><stop offset="1" stopColor="#ffd98a" stopOpacity="0" /></radialGradient>
        <linearGradient id="lib-table" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8c5a3b" /><stop offset="1" stopColor="#5d3a26" /></linearGradient>
      </defs>
      <rect width="1920" height="1080" fill="url(#lib-wall)" />
      <g transform={`translate(${pan * 0.3} 0)`}>
        {/* window with dusk sky */}
        <rect x="150" y="150" width="520" height="520" rx="10" fill="url(#lib-sky)" /><path d="M150 560 Q260 500 360 540 Q470 470 560 520 Q620 490 670 520 V670 H150Z" fill="#0f2a2a" />
        <path d="M410 150V670M150 410H670" stroke="#142625" strokeWidth="14" /><rect x="150" y="150" width="520" height="520" rx="10" fill="none" stroke="#2a3b39" strokeWidth="18" />
        <circle cx="520" cy="320" r="40" fill="#ffe6b0" opacity=".8" />
      </g>
      <g transform={`translate(${pan * 0.55} 0)`}>
        {/* bookshelf */}
        <rect x="1180" y="120" width="720" height="560" fill="#2a1d17" />
        {[0, 1, 2].map((r) => <rect key={r} x="1180" y={250 + r * 150} width="720" height="12" fill="#5d3a26" />)}
        {books.map((b, i) => <rect key={i} x={b.x - 20 + 20} y={(b.row ? 400 : 250) - b.h} width="30" height={b.h} rx="3" fill={b.c} opacity=".9" />)}
        {Array.from({ length: 17 }, (_, i) => <rect key={'r' + i} x={1200 + i * 40} y={550 - (90 + rnd('bk' + i) * 50)} width="30" height={90 + rnd('bk' + i) * 50} rx="3" fill={['#2d6a8f', '#e2b04a', '#a5472f', '#2a9d8f'][i % 4]} opacity=".85" />)}
        {/* hanging lamps */}
        {[860, 1120].map((x, i) => <g key={x}><path d={`M${x} 0 V${160 + i * 20}`} stroke="#0a1211" strokeWidth="4" /><path d={`M${x - 50} ${210 + i * 20} Q${x} ${120 + i * 20} ${x + 50} ${210 + i * 20}Z`} fill="#2a3b39" /><circle cx={x} cy={220 + i * 20} r="260" fill="url(#lib-lamp)" /><ellipse cx={x} cy={214 + i * 20} rx="38" ry="8" fill="#ffe3a0" /></g>)}
      </g>
      <rect y="720" width="1920" height="360" fill="url(#lib-table)" />
      <rect y="716" width="1920" height="12" fill="#a87a55" />
    </svg>
  );
}

export function Jobs() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const pan = range(f, [0, 150], [-40, 40], E.inOut);
  const s = v ? 1.3 : 1;
  const ox = v ? 540 : 960, oy = v ? 1160 : 560; // scene origin on the stage
  const card = pop(f, 14, 24);
  const plane = prog(f, 62, 34, E.inOut);
  const hired = pop(f, 104, 18);
  // plane path: laptop -> card, along an arc
  const lx = 0, ly = 120, cx = v ? 20 : 600, cy = v ? -300 : -170;
  const px = mix(lx, cx, plane), py = mix(ly, cy, plane) - Math.sin(plane * Math.PI) * 140;
  const rotY = Math.sin(f / 60) * 3 + pan * 0.05;
  return (
    <AbsoluteFill style={{ background: bgGrad }}>
      <div style={{ position: 'absolute', inset: 0, transform: `perspective(2400px) rotateY(${rotY}deg) scale(${1.04 + f * 0.0004})` }}><Library pan={pan} f={f} /></div>
      <div style={{ position: 'absolute', left: ox, top: oy, width: 0, height: 0, transform: `scale(${s})` }}>
        {/* students behind the table */}
        <svg width="1000" height="600" viewBox="-500 -440 1000 600" style={{ position: 'absolute', left: -500, top: -440, overflow: 'visible' }}>
          <Bust x={-190 + pan * 0.2} y={140} s={1.5} shirt="#e76f51" hijab="#2a9d8f" frame={f} look={Math.sin(f / 40) * 4} />
          <Bust x={190 + pan * 0.2} y={140} s={1.5} shirt="#2d6a8f" glasses frame={f + 20} skin="#8d5a3e" look={-4} />
          {/* laptop seen from behind */}
          <g transform="translate(0 120)">
            <path d="M-210 20 L210 20 L180 -150 L-180 -150Z" fill="#aab4b8" /><path d="M-210 20 L210 20 L214 34 L-214 34Z" fill="#6d777b" />
            <foreignObject x="-30" y="-100" width="60" height="60"><ArcadeMark size={60} /></foreignObject>
          </g>
        </svg>
        {/* job board cards (abstract) */}
        {[0, 1].map((i) => {
          const p = pop(f, 22 + i * 6, 20);
          return (
            <At key={i} x={(v ? -250 : -470) + i * (v ? 520 : 0)} y={(v ? -430 : -250) + (v ? 0 : i * 150)} s={0.75 * p} o={p * 0.85} rot={(i ? 4 : -4)}>
              <Glass radius={22} style={{ width: 360, padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}><div style={{ width: 52, height: 52, borderRadius: 14, background: T.primarySoft, display: 'grid', placeItems: 'center' }}><Icon name={i ? 'laptop' : 'book'} size={32} /></div>{bar('70%', 16)}</div>{bar('90%', 12, T.muted)}{bar('55%', 12, T.muted)}
              </Glass>
            </At>
          );
        })}
        {/* the main job card */}
        <At x={cx} y={cy} s={card * (v ? 1.05 : 1)} o={card} z={5}>
          <Glass radius={30} style={{ width: 520, padding: 30, display: 'flex', flexDirection: 'column', gap: 18, boxShadow: hired > 0.2 ? `0 0 90px -10px ${T.success}, 0 24px 60px -18px rgba(0,0,0,.7)` : undefined }}>
            <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}><div style={{ width: 72, height: 72, borderRadius: 20, background: T.primarySoft, display: 'grid', placeItems: 'center' }}><Icon name="briefcase" size={44} /></div><div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12 }}>{bar('88%', 20, T.fg)}{bar('52%', 14, T.border)}</div></div>
            {bar('100%', 13, T.muted)}{bar('78%', 13, T.muted)}
            <div style={{ display: 'flex', gap: 12 }}><div style={{ padding: '4px 22px 8px', borderRadius: 999, border: `1.5px solid ${T.primary}`, color: T.primary, fontFamily: FONT, fontWeight: 600, fontSize: 28 }}>প্রজেক্ট</div><div style={{ padding: '4px 22px 8px', borderRadius: 999, border: `1.5px solid ${T.accent}`, color: T.accent, fontFamily: FONT, fontWeight: 600, fontSize: 28, display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="lock" size={24} color={T.accent} />শুধু আমন্ত্রিতরা</div></div>
          </Glass>
          {hired > 0 && (
            <div style={{ position: 'absolute', right: -26, bottom: -34, transform: `scale(${hired})`, display: 'flex', gap: 10, alignItems: 'center', padding: '6px 28px 10px', borderRadius: 999, background: T.success, color: '#06241a', fontFamily: FONT, fontWeight: 600, fontSize: 38, boxShadow: '0 16px 40px -10px rgba(0,0,0,.6)' }}>নিয়োগ হয়েছে <Icon name="check" size={36} color="#06241a" stroke={3.2} /></div>
          )}
        </At>
        {/* proposal paper plane */}
        {plane > 0 && plane < 1 && (
          <>
            <svg width="1000" height="800" viewBox="-500 -500 1000 800" style={{ position: 'absolute', left: -500, top: -500, pointerEvents: 'none' }}>
              {[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((t, i) => plane > t && <circle key={i} cx={mix(lx, cx, t)} cy={mix(ly, cy, t) - Math.sin(t * Math.PI) * 140} r={7 - i * 0.7} fill={T.primary} opacity={0.7 - i * 0.08} />)}
            </svg>
            <At x={px} y={py} rot={mix(-30, 25, plane)} s={mix(1, 0.7, plane)} z={9}><Icon name="plane" size={90} color={T.fg} stroke={1.6} style={{ filter: `drop-shadow(0 0 14px ${T.primary})` }} /></At>
          </>
        )}
      </div>
      <Headline text="কাজ দিন বা কাজ নিন" start={6} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: v ? 400 : 214, display: 'flex', justifyContent: 'center', gap: 22, flexWrap: 'wrap', padding: '0 30px' }}>
        <Chip text="টাস্ক" icon="check" start={46} /><Chip text="প্রজেক্ট" icon="briefcase" start={54} color={T.accent} /><Chip text="প্রাইভেট পোস্ট" icon="lock" start={62} color={T.info} />
      </div>
      <Motes count={22} seed="lib" color="#ffd98a" opacity={0.5} />
    </AbsoluteFill>
  );
}

/* ---------------- 0:05-0:11  couriers offer, you choose ---------------- */
const ROUTE: [number, number][] = [[-220, -224], [-220, 170], [300, 170], [300, 200]];
const STATIONS = [{ id: 'bike', x: -460, xv: -400, label: 'bike', hue: T.primary }, { id: 'motorbike', x: -220, xv: -220, label: 'motorbike', hue: T.accent }, { id: 'van', x: 20, xv: 20, label: 'van', hue: T.info }];
function MapArt() {
  const blocks = [[-760, -420], [-560, -420], [60, -420], [300, -420], [540, -420], [-760, 60], [-520, 60], [60, 40], [-760, 330], [-420, 330], [-100, 330], [480, 330], [620, 90]];
  return (
    <g>
      <rect x="-1800" y="-1800" width="4200" height="4200" fill="#0b1819" />
      {blocks.map(([x, y], i) => <rect key={i} x={x} y={y} width={i % 3 === 0 ? 180 : 150} height={i % 2 ? 140 : 170} rx="16" fill="#112426" stroke="#183033" strokeWidth="3" />)}
      <path d="M560 -500 Q620 -250 520 -100 Q430 60 470 260 Q500 400 700 520" stroke="#0e3340" strokeWidth="80" fill="none" strokeLinecap="round" /><ellipse cx="-560" cy="-30" rx="130" ry="70" fill="#12342a" />
      {[-250, -30, 170, 330].map((y) => <g key={y}><path d={`M-1400 ${y}H1600`} stroke="#18292c" strokeWidth="60" /><path d={`M-1400 ${y}H1600`} stroke="#27403f" strokeWidth="3" strokeDasharray="26 22" /></g>)}
      {[-460, -220, 20, 300, 520].map((x) => <g key={x}><path d={`M${x} -1200V1300`} stroke="#18292c" strokeWidth="60" /><path d={`M${x} -1200V1300`} stroke="#27403f" strokeWidth="3" strokeDasharray="26 22" /></g>)}
    </g>
  );
}
function Marker({ x, y, icon, hue, s = 1, o = 1, ring = 0 }: { x: number; y: number; icon: string; hue: string; s?: number; o?: number; ring?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} opacity={o}>
      {ring > 0 && <circle r={44 + ring * 40} fill="none" stroke={hue} strokeWidth="4" opacity={1 - ring} />}
      <circle r="42" fill="#0e1b1d" stroke={hue} strokeWidth="5" />
      <foreignObject x="-26" y="-26" width="52" height="52"><Icon name={icon} size={52} color={hue} stroke={1.7} /></foreignObject>
    </g>
  );
}
export function Courier() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const T0 = 117; // the tap
  const ty = 590, k = v ? 1.08 : 1;
  const toStage = (x: number, y: number): [number, number] => (v ? [(500 + x) * k, (ty + y + 380 - 11) * k] : [960 + x, ty + y]);
  const view = v ? '460 -380 1000 1800' : '0 0 1920 1080';
  const chosen = prog(f, T0, 14);
  const L = polyLength(ROUTE);
  const dRoute = prog(f, 142, 32, E.inOut) * L;
  const route = polyAt(ROUTE, dRoute);
  const delivered = pop(f, 172, 14);
  const gather = prog(f, 126, 14, E.inOut);
  const loaded = f >= 142;
  const riderPos = loaded ? route : { x: -220, y: mix(-30, -224, gather) };
  const [cx0, cy0] = toStage(-100, 270), [cx1, cy1] = toStage(-190, 78);
  const cursor = { x: range(f, [84, 116], [cx0, cx1], E.inOut), y: range(f, [84, 116], [cy0, cy1], E.inOut) };
  const [rx, ry] = toStage(-220, 60);
  const [dx, dy] = toStage(410, 250);
  return (
    <AbsoluteFill style={{ background: T.deep0 }}>
      <svg viewBox={view} preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        <defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9" /></filter></defs>
        <g transform={`translate(960 ${ty})`}>
          <MapArt />
          {/* doorstep house A, with the parcel */}
          <g transform="translate(-220 -300)"><rect x="-90" y="-62" width="180" height="124" rx="14" fill="#173236" stroke={T.primary} strokeWidth="3" /><path d="M-90 -62 L0 -118 L90 -62Z" fill="#1f4a46" /><rect x="-26" y="14" width="52" height="48" rx="6" fill="#0b1819" />
            {!loaded && gather < 1 && <g transform="translate(0 76)"><circle r={50 + Math.sin(f / 6) * 6} fill={T.accent} opacity=".16" /><Parcel s={0.8} /></g>}</g>
          {/* buyer B */}
          <g transform="translate(300 310)"><rect x="-80" y="-56" width="160" height="112" rx="14" fill="#173236" stroke={T.success} strokeWidth="3" /><path d="M-80 -56 L0 -106 L80 -56Z" fill="#1f4a46" /><foreignObject x="-30" y="-24" width="60" height="60"><Icon name="home" size={60} color={T.success} /></foreignObject></g>
          {/* glowing route */}
          {chosen > 0.4 && <>
            <polyline points={ROUTE.map((p) => p.join(',')).join(' ')} fill="none" stroke={T.primary} strokeWidth="18" strokeLinejoin="round" strokeLinecap="round" filter="url(#glow)" opacity=".8" strokeDasharray={L} strokeDashoffset={L - dRoute} />
            <polyline points={ROUTE.map((p) => p.join(',')).join(' ')} fill="none" stroke="#c9fff2" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={L} strokeDashoffset={L - dRoute} />
          </>}
          {STATIONS.map((st, i) => {
            const arrive = prog(f, 14 + i * 12, 26, E.inOut);
            const isChosen = st.id === 'motorbike';
            if (isChosen && f >= 126) return null;
            const fade = isChosen ? 1 : 1 - prog(f, T0 + 2, 12);
            return <Marker key={st.id} x={mix(-760, v ? st.xv : st.x, arrive)} y={-30} icon={st.label} hue={st.hue} o={fade} ring={isChosen ? prog(f, T0, 20, (t) => t) : 0} />;
          })}
          {f >= 126 && <Marker x={riderPos.x} y={riderPos.y} icon="motorbike" hue={T.accent} s={1.12} />}
          {loaded && dRoute < L - 1 && <g transform={`translate(${riderPos.x + 36} ${riderPos.y - 40})`}><Parcel s={0.45} /></g>}
        </g>
      </svg>
      {/* offer bubbles under each courier: a fee and a time, shapes only (no real prices) */}
      {STATIONS.map((st, i) => {
        const p = pop(f, 36 + i * 15, 20);
        const isChosen = st.id === 'motorbike';
        const fade = (isChosen ? 1 - prog(f, T0 + 18, 10) : 1 - prog(f, T0 + 2, 12));
        const [x, y] = toStage(v ? st.xv : st.x, 78);
        return (
          <At key={st.id} x={x} y={y} s={(isChosen ? 1 + chosen * 0.16 : 1) * p * (v ? 1.05 : 1)} o={Math.min(1, p) * fade} z={6}>
            <Glass radius={22} tint={0.8} style={{ padding: '12px 20px', display: 'flex', flexDirection: 'column', gap: 10, border: `2px solid ${isChosen && chosen > 0 ? st.hue : 'rgba(255,255,255,.14)'}`, boxShadow: isChosen && chosen > 0 ? `0 0 50px -6px ${st.hue}` : undefined }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ fontFamily: FONT, fontWeight: 600, fontSize: 40, color: T.accent }}>৳</span>{bar(92, 14, T.border)}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Icon name="clock" size={34} color={T.mutedFg} />{bar(92, 14, T.muted)}</div>
            </Glass>
          </At>
        );
      })}
      {f >= 84 && f < T0 + 16 && <Cursor x={cursor.x} y={cursor.y} press={prog(f, T0 - 1, 3, (t) => t)} />}
      <Ripple x={rx} y={ry} start={T0} r={70} color={T.accent} />
      {delivered > 0 && (
        <At x={dx} y={dy} s={delivered} z={8}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '8px 30px 12px', borderRadius: 999, background: T.success, color: '#06241a', fontFamily: FONT, fontWeight: 600, fontSize: v ? 48 : 42, boxShadow: '0 20px 50px -10px rgba(0,0,0,.6)', whiteSpace: 'nowrap' }}>ডেলিভারি সম্পন্ন <Icon name="check" size={44} color="#06241a" stroke={3.2} /></div>
        </At>
      )}
      <Headline text="ডেলিভারি পার্টনার নিজের ফি ও সময় দেন" start={6} sub="সিদ্ধান্ত আপনার" size={v ? 74 : 62} />
    </AbsoluteFill>
  );
}

/* ---------------- 0:11-0:16  verified, secured, encrypted ---------------- */
const SHIELD = 'M0 -150 L120 -105 V10 Q120 110 0 170 Q-120 110 -120 10 V-105Z';
const shieldPts: [number, number][] = (() => {
  const q = (p0: [number, number], c: [number, number], p1: [number, number], n: number) => Array.from({ length: n }, (_, i) => { const t = (i + 1) / n; return [(1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]] as [number, number]; });
  return [[0, -150], [120, -105], [120, 10], ...q([120, 10], [120, 110], [0, 170], 14), ...q([0, 170], [-120, 110], [-120, 10], 14), [-120, -105], [0, -150]] as [number, number][];
})();
export function Trust() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const idP = pop(f, 4, 20), scan = prog(f, 20, 36, E.inOut), ok = pop(f, 72, 14);
  const phoneP = pop(f, 84, 22), ring = prog(f, 88, 40, E.inOut);
  const shieldForm = prog(f, 92, 26, E.inOut), shieldFill = prog(f, 116, 14);
  const msg = (i: number) => pop(f, 112 + i * 9, 16);
  const pos = v
    ? { id: { x: 290, y: 1130, s: 0.82 }, ph: { x: 800, y: 1130, s: 0.74 }, sh: { x: 540, y: 640, s: 1.15 } }
    : { id: { x: 400, y: 560, s: 1.15 }, ph: { x: 1540, y: 560, s: 0.96 }, sh: { x: 960, y: 530, s: 1.25 } };
  const len = polyLength(shieldPts);
  const dots = Array.from({ length: 80 }, (_, i) => {
    const target = polyAt(shieldPts, (i / 80) * len);
    const a = rnd('sa' + i) * Math.PI * 2, d = 360 + rnd('sd' + i) * 400;
    const p = prog(f, 90 + (i % 10) * 1.2, 24, E.inOut);
    return { x: mix(Math.cos(a) * d, target.x, p), y: mix(Math.sin(a) * d, target.y, p), o: p < 1 ? 0.9 * prog(f, 84, 8, (t) => t) : 0, r: 3 + rnd('sr' + i) * 4 };
  });
  return (
    <AbsoluteFill style={{ background: bgGrad }}>
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(700px at ${pos.sh.x}px ${pos.sh.y}px, ${T.a('primary', 0.2 * shieldForm)}, transparent)` }} />
      {/* courier ID card with the scan */}
      <At x={pos.id.x} y={pos.id.y} s={pos.id.s * idP} o={idP}>
        <div style={{ position: 'relative', width: 520, height: 330, borderRadius: 28, background: `linear-gradient(145deg, hsl(200 20% 17%), hsl(200 20% 11%))`, border: `3px solid ${ok > 0.3 ? T.success : 'rgba(255,255,255,.16)'}`, boxShadow: ok > 0.3 ? `0 0 70px -8px ${T.success}` : '0 30px 70px -20px rgba(0,0,0,.8)', overflow: 'hidden', padding: 32, display: 'flex', gap: 28 }}>
          <div style={{ width: 150, height: 190, borderRadius: 18, background: T.muted, display: 'grid', placeItems: 'center' }}><Icon name="user" size={96} color={T.mutedFg} stroke={1.4} /></div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 10 }}>{bar('90%', 20, T.fg)}{bar('62%', 14)}{bar('78%', 14, T.muted)}{bar('48%', 14, T.muted)}</div>
          <div style={{ position: 'absolute', right: 28, bottom: 26 }}><Icon name="bike" size={52} color={T.accent} /></div>
          {scan > 0 && scan < 1 && <div style={{ position: 'absolute', left: 0, right: 0, top: scan * 330 - 60, height: 60, background: `linear-gradient(180deg, transparent, ${T.a('primary', 0.5)})`, borderBottom: `4px solid ${T.primary}`, boxShadow: `0 8px 30px ${T.primary}` }} />}
          {ok > 0 && <div style={{ position: 'absolute', right: 26, top: 24, width: 74, height: 74, borderRadius: '50%', background: T.success, display: 'grid', placeItems: 'center', transform: `scale(${ok})` }}><Icon name="check" size={46} color="#06241a" stroke={3.4} /></div>}
        </div>
      </At>
      {/* authenticator phone */}
      <At x={pos.ph.x} y={pos.ph.y} s={pos.ph.s * phoneP} o={phoneP}>
        <Phone glow={T.accent}>
          <div style={{ width: 300, height: 630, display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 90, gap: 40 }}>
            <Icon name="lock" size={56} color={T.accent} />
            <div style={{ position: 'relative', width: 210, height: 210 }}>
              <svg width="210" height="210" viewBox="0 0 210 210" style={{ transform: 'rotate(-90deg)' }}><circle cx="105" cy="105" r="92" fill="none" stroke={T.muted} strokeWidth="14" /><circle cx="105" cy="105" r="92" fill="none" stroke={T.primary} strokeWidth="14" strokeLinecap="round" strokeDasharray={2 * Math.PI * 92} strokeDashoffset={2 * Math.PI * 92 * (1 - ring)} /></svg>
              <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}><Icon name="shield" size={84} color={T.primary} /></div>
            </div>
            <div style={{ display: 'flex', gap: 12 }}>{Array.from({ length: 6 }, (_, i) => <div key={i} style={{ width: 28, height: 28, borderRadius: '50%', background: ring * 6 > i ? T.fg : T.border, transition: 'none' }} />)}</div>
          </div>
        </Phone>
      </At>
      {/* shield forming around the logo */}
      <div style={{ position: 'absolute', left: pos.sh.x, top: pos.sh.y, width: 0, height: 0, transform: `scale(${pos.sh.s})` }}>
        <svg width="600" height="600" viewBox="-300 -300 600 600" style={{ position: 'absolute', left: -300, top: -300, overflow: 'visible' }}>
          <defs><filter id="sg" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="10" /></filter></defs>
          {dots.map((d, i) => d.o > 0 && <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={i % 3 ? T.primary : T.accent} opacity={d.o} />)}
          {shieldForm > 0.85 && <path d={SHIELD} fill="none" stroke={T.primary} strokeWidth="14" filter="url(#sg)" opacity={0.7 * prog(f, 114, 12)} />}
          <path d={SHIELD} fill={`hsl(166 50% 14% / ${shieldFill * 0.9})`} stroke={T.primary} strokeWidth="9" strokeLinejoin="round" strokeDasharray={1000} strokeDashoffset={1000 * (1 - prog(f, 108, 18))} opacity={prog(f, 106, 6)} />
          <foreignObject x="-70" y="-100" width="140" height="140" style={{ opacity: shieldFill }}><ArcadeMark size={140} /></foreignObject>
          <foreignObject x="-24" y="70" width="48" height="48" style={{ opacity: shieldFill }}><Icon name="lock" size={48} color={T.accent} stroke={2.4} /></foreignObject>
        </svg>
      </div>
      {/* encrypted chat bubbles */}
      {[0, 1, 2].map((i) => {
        const p = msg(i);
        const [bx, by] = v ? [[210, 880], [850, 900], [540, 1380]][i] : [[760, 840], [1180, 850], [1235, 300]][i] as number[];
        return (
          <At key={i} x={bx} y={by + Math.sin(f / 18 + i) * 8} s={p} o={p} rot={i === 1 ? 3 : -3} z={7}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 24px', borderRadius: i === 1 ? '28px 28px 8px 28px' : '28px 28px 28px 8px', background: i === 1 ? T.primary : T.card, border: `1.5px solid ${i === 1 ? T.primary : T.border}` }}>
              <Icon name="lock" size={32} color={i === 1 ? T.primaryFg : T.accent} stroke={2.2} />{bar(i === 2 ? 150 : 110, 14, i === 1 ? 'rgba(6,20,18,.55)' : T.border)}
            </div>
          </At>
        );
      })}
      <Headline text="যাচাই করা ডেলিভারি পার্টনার" start={4} end={80} />
      <Headline text="গুগল অথেনটিকেটরে সুরক্ষিত" start={86} end={118} />
      <Headline text="এনক্রিপ্টেড চ্যাট" start={120} />
    </AbsoluteFill>
  );
}

/* ---------------- 0:16-0:20  the end card ---------------- */
export function End() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const siteUrl = useContext(SiteUrl);
  const zoom = range(f, [0, 110], [v ? 1.9 : 1.4, 1.0], E.inOut);
  const unfurl = prog(f, 4, 34, E.enter);
  const logoP = prog(f, 14, 24);
  const bloom = Math.sin(Math.PI * prog(f, 24, 34, (t) => t));
  const scallops = v ? 9 : 16;
  const cx = v ? 540 : 960, cy = v ? 760 : 430;
  return (
    <AbsoluteFill>
      <Campus mood="night" zoom={zoom} focus={{ x: 960, y: 700 }} />
      <Motes count={50} seed="e" color="#ffd98a" opacity={0.8} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: v ? 150 : 130, transformOrigin: 'top', transform: `scaleY(${unfurl})` }}>
        <svg width="100%" height="100%" viewBox={`0 0 ${scallops * 120} 130`} preserveAspectRatio="none">{Array.from({ length: scallops }, (_, i) => <path key={i} d={`M${i * 120} 0 H${i * 120 + 120} V70 Q${i * 120 + 60} 130 ${i * 120} 70Z`} fill={i % 2 ? '#0f5c4c' : T.primary} />)}</svg>
      </div>
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(640px at ${cx}px ${cy}px, rgba(255,226,160,${0.5 * bloom}), transparent)`, mixBlendMode: 'screen' }} />
      {/* falling green leaves */}
      <svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        {Array.from({ length: 26 }, (_, i) => {
          const t = prog(f, 20 + rnd('l' + i) * 24, 90, (x) => x);
          const x = rnd('lx' + i) * 1920 + Math.sin(t * 8 + i) * 50, y = -40 + t * 1200;
          return <ellipse key={i} cx={x} cy={y} rx="16" ry="8" fill={i % 3 ? T.primary : T.success} opacity={t > 0 && t < 1 ? 0.85 : 0} transform={`rotate(${t * 360 + i * 20} ${x} ${y})`} />;
        })}
      </svg>
      <At x={cx} y={cy} s={mix(0.82, 1, logoP)} o={logoP} z={10}>
        <Glass radius={54} style={{ padding: '44px 72px' }}><LogoLockup size={v ? 190 : 230} /></Glass>
      </At>
      <div style={{ position: 'absolute', left: 0, right: 0, top: v ? 1010 : 640, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, opacity: prog(f, 34, 16), transform: `translateY(${(1 - prog(f, 34, 16)) * 20}px)`, padding: '0 40px' }}>
        <div style={{ fontFamily: FONT, fontWeight: 600, fontSize: v ? 68 : 62, color: T.fg, textAlign: 'center', lineHeight: 1.4, padding: '4px 36px 12px', borderRadius: 26, background: 'rgba(6,16,15,.55)', border: '1.5px solid rgba(255,255,255,.08)' }}>ক্যাম্পাসহাট — ক্যাম্পাস জীবনের সবকিছু</div>
        <div style={{ fontFamily: FONT, fontWeight: 600, fontSize: v ? 58 : 52, color: T.primary, textShadow: '0 2px 14px rgba(0,0,0,.6)' }} lang="en">{siteUrl}</div>
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: v ? 1480 : 828, textAlign: 'center', fontFamily: FONT, fontWeight: 400, fontSize: v ? 32 : 28, color: 'rgba(244,247,246,.8)', opacity: prog(f, 50, 16), textShadow: '0 2px 10px rgba(0,0,0,.7)' }} lang="en">Made by S. M. Nasrullah Hamim, Mst Tamanna Akter Hira</div>
    </AbsoluteFill>
  );
}
export { Chip };
