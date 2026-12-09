import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { Campus, Motes } from '../components/Campus';
import { MedStudent, SitStudent } from '../components/People';
import { LogoLockup, ArcadeMark } from '../components/Logo';
import { Chip, Cursor, Glass, Headline, Icon, Parcel, Phone, PriceTag, Ripple, ShapeCard, tilt } from '../components/ui';
import { E, mix, prog, range, rnd, useLayout } from '../lib';
import { FONT, T } from '../theme';

const bgGrad = `radial-gradient(1200px 800px at 50% 40%, ${T.deep1}, ${T.deep0} 70%)`;
const At = ({ x, y, s = 1, children, rot = 0, o = 1, z }: { x: number; y: number; s?: number; rot?: number; o?: number; z?: number; children: React.ReactNode }) => (
  <div style={{ position: 'absolute', left: x, top: y, transform: `translate(-50%,-50%) rotate(${rot}deg) scale(${s})`, opacity: o, zIndex: z }}>{children}</div>
);
const spring = (f: number, start: number, dur = 22) => { const p = prog(f, start, dur, (t) => 1 - Math.pow(1 - t, 3) * Math.cos(t * 7)); return Math.max(0, p); };

/* ---------------- 0:00-0:04  the worry ---------------- */
export function Worry() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const zoom = range(f, [0, 134], [1, v ? 1.6 : 1.75], E.inOut);
  const tag = spring(f, 18);
  const arrowT = ((f - 30) % 42 + 42) % 42 / 42;
  return (
    <AbsoluteFill>
      <Campus mood="golden" zoom={zoom} focus={{ x: v ? 1010 : 960, y: 700 }}>
        <SitStudent x={960} y={812} s={1.1} />
        <PriceTag x={1018} y={640} s={0.92} rot={-10} scale={tag} />
        <g transform={`translate(1190 ${700 - arrowT * 46})`} opacity={f > 32 ? Math.sin(Math.PI * arrowT) : 0}>
          <path d="M0 -34 L26 -4 H10 V30 H-10 V-4 H-26Z" fill={T.danger} stroke="#5a1410" strokeWidth="3" strokeLinejoin="round" />
        </g>
      </Campus>
      <Motes count={46} />
      <Headline text="বইয়ের দাম বেশি?" start={4} />
    </AbsoluteFill>
  );
}

/* ---------------- 0:04-0:08  where is my equipment ---------------- */
export function Gear() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const zoom = range(f, [0, 130], [v ? 1.25 : 1.45, v ? 1.38 : 1.62], E.inOut);
  const bub = spring(f, 26);
  return (
    <AbsoluteFill>
      <Campus mood="golden" zoom={zoom} focus={{ x: v ? 1040 : 1060, y: v ? 680 : 740 }} pan={v ? 0 : -30}>
        <MedStudent x={930} y={816} s={1.05} frame={f} />
        {/* thought bubble */}
        <g transform={`translate(760 330) scale(${bub})`}>
          <circle cx="86" cy="150" r="10" fill="#fff" opacity=".95" /><circle cx="64" cy="124" r="16" fill="#fff" opacity=".95" />
          <g fill="#fff"><ellipse cx="0" cy="40" rx="120" ry="70" /><circle cx="-80" cy="52" r="48" /><circle cx="80" cy="56" r="48" /><circle cx="-40" cy="-10" r="52" /><circle cx="40" cy="-10" r="50" /></g>
          <text x="0" y="76" textAnchor="middle" fontFamily={FONT} fontWeight="600" fontSize="130" fill={T.brickDark}>?</text>
        </g>
      </Campus>
      <Motes count={36} seed="g" />
      <Headline text="যন্ত্রপাতি খুঁজে পাচ্ছেন না?" start={20} />
    </AbsoluteFill>
  );
}

/* ---------------- 0:08-0:13  the site ---------------- */
const TILE_X = [16, 268, 520, 772, 1024]; // the five category tiles of the real home page (css px)
function SiteScreen({ f }: { f: number }) {
  const heroP = prog(f, 28, 16);
  const pick = prog(f, 98, 8) * (1 - prog(f, 124, 8));
  const cx = range(f, [58, 92, 104, 118, 128, 144], [980, 444, 444, 392, 392, 900], E.inOut);
  const cy = range(f, [58, 92, 104, 118, 128, 144], [470, 34, 34, 290, 290, 560], E.inOut);
  const press1 = prog(f, 93, 3, (t) => t) * (1 - prog(f, 97, 5, (t) => t));
  const press2 = prog(f, 119, 3, (t) => t) * (1 - prog(f, 123, 5, (t) => t));
  return (
    <div style={{ position: 'relative', width: 1280, height: 720, background: 'hsl(200 24% 8%)', overflow: 'hidden', borderRadius: 6 }}>
      <Img src={staticFile('ui/home-hero.png')} style={{ position: 'absolute', left: 0, top: 0, width: 1280, height: 400, opacity: heroP, transform: `translateY(${(1 - heroP) * 18}px)` }} />
      {TILE_X.map((x, i) => {
        const p = prog(f, 44 + i * 5, 14);
        return (
          <div key={x} style={{ position: 'absolute', left: 0, top: 0, width: 1280, height: 720, clipPath: `inset(425px ${1280 - (x + 244)}px ${720 - 565}px ${x - 4}px)`, opacity: p, transform: `translateY(${(1 - p) * 36}px)` }}>
            <Img src={staticFile('ui/home-categories.png')} style={{ position: 'absolute', left: 0, top: 425, width: 1280, height: 140 }} />
          </div>
        );
      })}
      <Img src={staticFile('ui/uni-picker.png')} style={{ position: 'absolute', left: 150, top: 0, width: 760, height: 360, opacity: pick }} />
      <Ripple x={444} y={34} start={93} r={60} />
      <Ripple x={392} y={292} start={119} r={60} />
      <Cursor x={cx} y={cy} press={Math.max(press1, press2)} />
    </div>
  );
}

export function Site() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const sc = (v ? 0.72 : 0.8) * mix(1, 1.12, prog(f, 0, 150, E.inOut));
  const rotY = mix(-18, -4, prog(f, 0, 70, E.inOut));
  const cursorX = range(f, [58, 92, 104, 118, 128, 144], [980, 444, 444, 392, 392, 900]);
  const logoIn = prog(f, 4, 26);
  const logoFill = prog(f, 26, 12);
  const logoOut = prog(f, 54, 20, E.inOut);
  const cardsStart = 122;
  const cards = [{ icon: 'book', hue: T.primary }, { icon: 'medical', hue: T.accent }, { icon: 'calculator', hue: T.info }];
  const cardW = v ? 300 : 225;
  const cardPos = v ? [[200, 1330], [540, 1400], [880, 1330]] : [[640, 835], [960, 860], [1280, 835]];
  const cy = v ? 880 : 520;
  // portrait: the camera pushes into the top-left of the screen (header + university picker); landscape keeps the whole laptop
  const z = v ? mix(1, 1.75, prog(f, 30, 90, E.inOut)) : 1;
  const P = { x: 540 + (50 + 430 - 690) * sc, y: cy + (40 + 150 - 417) * sc };
  const camera = `translate(540px, 900px) scale(${z}) translate(${-P.x}px, ${-P.y}px)`;
  return (
    <AbsoluteFill style={{ background: bgGrad }}>
      <div style={{ position: 'absolute', inset: 0, transformOrigin: '0 0', transform: v ? camera : undefined }}>
      <div style={{ position: 'absolute', left: '50%', top: cy + 60, width: 1500, height: 500, transform: 'translate(-50%,-50%)', background: `radial-gradient(closest-side, ${T.a('primary', 0.28)}, transparent)`, filter: 'blur(20px)' }} />
      <div style={{ position: 'absolute', left: '50%', top: cy, width: 1380, height: 834, transform: `translate(-50%,-50%) perspective(2600px) rotateX(5deg) rotateY(${rotY}deg) scale(${sc})`, opacity: 0.35 + 0.65 * prog(f, 0, 30) }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: 1380, height: 800, borderRadius: 30, background: '#0b0f12', border: '3px solid #2b363b', boxShadow: '0 60px 120px -30px rgba(0,0,0,.85)' }} />
        <div style={{ position: 'absolute', left: 50, top: 40, width: 1280, height: 720 }}><SiteScreen f={f} /></div>
        <div style={{ position: 'absolute', left: 580, top: 14, width: 220, height: 12, borderRadius: 6, background: '#05080a' }} />
        <div style={{ position: 'absolute', left: -90, top: 800, width: 1560, height: 34, borderRadius: '0 0 40px 40px', background: 'linear-gradient(#aab4b8, #6d777b)', boxShadow: '0 30px 60px rgba(0,0,0,.6)' }}><div style={{ margin: '0 auto', width: 220, height: 12, borderRadius: '0 0 14px 14px', background: '#586266' }} /></div>
      </div>

      </div>

      {/* logo reveal */}
      {logoOut < 1 && (
        <At x={v ? 540 : 960} y={v ? 700 : 500} s={mix(1, 0.7, logoOut)} o={(1 - logoOut) * prog(f, 2, 6)}>
          <Glass radius={44} style={{ padding: '36px 60px' }}><LogoLockup size={190} draw={logoIn} fillAlpha={logoFill} textOpacity={prog(f, 30, 12)} /></Glass>
        </At>
      )}
      {f >= 20 && f < 34 && <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(500px at ${v ? 540 : 960}px ${v ? 700 : 500}px, ${T.a('accent', 0.35 * Math.sin(Math.PI * prog(f, 20, 14, (t) => t)))}, transparent)`, mixBlendMode: 'screen' }} />}

      {/* chips */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: v ? 210 : 36, display: 'flex', justifyContent: 'center', gap: 28, flexWrap: 'wrap', padding: '0 40px' }}>
        <Chip text="নতুন ও পুরোনো বই" icon="book" start={96} />
        <Chip text="মেডিকেল যন্ত্রপাতি" icon="stethoscope" start={106} color={T.accent} />
      </div>

      {/* result cards pop out of the screen, tilting toward the cursor */}
      {cards.map((c, i) => {
        const p = spring(f, cardsStart + i * 5, 24);
        const [px, py] = cardPos[i];
        const cursorStageX = (v ? 540 : 960) + (cursorX - 640) * sc;
        const { rx, ry } = tilt(px, py, cursorStageX, v ? 1000 : 600, 0.03);
        return (
          <div key={i} style={{ position: 'absolute', left: px, top: py + (1 - p) * 120, transform: `translate(-50%,-50%) perspective(1200px) rotateX(${rx}deg) rotateY(${ry}deg) rotate(${(i - 1) * 3}deg) scale(${0.6 + 0.4 * p})`, opacity: Math.min(1, p * 1.4) }}>
            <ShapeCard icon={c.icon} hue={c.hue} w={cardW} />
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

/* ---------------- 0:13-0:17  buy and sell ---------------- */
function BuyScreen({ f }: { f: number }) {
  const press = prog(f, 28, 3, (t) => t) * (1 - prog(f, 32, 5, (t) => t));
  return (
    <div style={{ width: 300, height: 630, background: T.bg, position: 'relative' }}>
      <div style={{ height: 300, background: `linear-gradient(145deg, ${T.muted}, hsl(200 18% 14%))`, display: 'grid', placeItems: 'center' }}><Icon name="book" size={130} color={T.primary} stroke={1.3} /></div>
      <div style={{ padding: '22px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <svg width="112" height="48" viewBox="0 0 140 60"><path d="M0 30 L26 0 H132 Q140 0 140 8 V52 Q140 60 132 60 H26Z" fill={T.accent} /><circle cx="24" cy="30" r="7" fill={T.bg} /><text x="84" y="46" textAnchor="middle" fontFamily={FONT} fontWeight="600" fontSize="44" fill={T.accentFg}>৳</text></svg>
        <div style={{ height: 16, width: '90%', borderRadius: 8, background: T.border }} /><div style={{ height: 14, width: '64%', borderRadius: 8, background: T.muted }} /><div style={{ height: 14, width: '76%', borderRadius: 8, background: T.muted }} />
      </div>
      <div style={{ position: 'absolute', left: 22, right: 22, bottom: 30, height: 70, borderRadius: 20, background: T.primary, color: T.primaryFg, fontFamily: FONT, fontWeight: 600, fontSize: 36, display: 'grid', placeItems: 'center', transform: `scale(${1 - press * 0.06})`, filter: `brightness(${1 + press * 0.2})` }}>কিনুন</div>
    </div>
  );
}
function SellScreen({ f }: { f: number }) {
  const flash = prog(f, 28, 2, (t) => t) * (1 - prog(f, 30, 8, (t) => t));
  const phase2 = prog(f, 36, 14, E.inOut);
  const sold = prog(f, 66, 4, (t) => t);
  return (
    <div style={{ width: 300, height: 630, background: T.bg, position: 'relative', overflow: 'hidden' }}>
      {/* viewfinder */}
      <div style={{ position: 'absolute', left: 0, top: 0, width: 300, height: 560, background: '#0a1114', opacity: 1 - phase2 }}>
        <svg width="300" height="560" viewBox="0 0 300 560">
          <rect x="30" y="140" width="240" height="280" rx="8" fill="#16262a" />
          {[[30, 140, 1, 1], [270, 140, -1, 1], [30, 420, 1, -1], [270, 420, -1, -1]].map(([x, y, a, b], i) => <path key={i} d={`M${x} ${y + 40 * b} V${y} H${x + 40 * a}`} stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" />)}
          <g transform="translate(150 285)"><rect x="-84" y="-46" width="168" height="92" rx="6" fill="#2d5fa8" /><rect x="-76" y="46" width="152" height="14" rx="3" fill="#f5f0e1" /><rect x="-84" y="-46" width="16" height="92" rx="4" fill="#224a86" /><circle cx="14" cy="0" r="22" fill="none" stroke="#f1c24a" strokeWidth="4" /></g>
          <circle cx="150" cy="500" r="34" fill="none" stroke="#fff" strokeWidth="5" /><circle cx="150" cy="500" r="26" fill="#fff" transform={`scale(${1})`} />
        </svg>
      </div>
      {/* listing */}
      <div style={{ position: 'absolute', left: 0, top: 330 + (1 - phase2) * 330, width: 300, height: 300, padding: '0 22px', opacity: phase2 }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <div style={{ width: 96, height: 96, borderRadius: 16, background: T.muted, display: 'grid', placeItems: 'center' }}><Icon name="book" size={56} color={T.primary} /></div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}><div style={{ height: 14, width: '92%', borderRadius: 7, background: T.border }} /><div style={{ height: 12, width: '60%', borderRadius: 7, background: T.muted }} /></div>
        </div>
        <svg width="140" height="60" viewBox="0 0 140 60" style={{ marginTop: 16 }}><PriceTag x={0} y={0} sold={sold} /></svg>
        {sold > 0.5 && <div style={{ marginTop: 10, display: 'inline-flex', gap: 8, alignItems: 'center', padding: '4px 20px 8px', borderRadius: 999, background: T.success, color: '#06241a', fontFamily: FONT, fontWeight: 600, fontSize: 30, transform: `scale(${spring(f, 66, 14)})` }}>বিক্রি হয়েছে <Icon name="check" size={28} color="#06241a" stroke={3} /></div>}
      </div>
      {flash > 0 && <div style={{ position: 'absolute', inset: 0, background: '#fff', opacity: flash * 0.9 }} />}
    </div>
  );
}

export function BuySell() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const ps = v ? 1.2 : 0.92;
  const L = v ? { x: 290, y: 1000 } : { x: 570, y: 610 };
  const R = v ? { x: 790, y: 1000 } : { x: 1350, y: 610 };
  const pin = prog(f, 4, 22);
  // parcel arc out of the left phone
  const pp = prog(f, 34, 40, E.inOut);
  const px = L.x + 20 + pp * (v ? 170 : 420), py = L.y - 20 - Math.sin(pp * Math.PI) * 150 - pp * 40;
  const burst = prog(f, 66, 36, E.standard);
  return (
    <AbsoluteFill style={{ background: bgGrad }}>
      <div style={{ position: 'absolute', left: v ? 0 : '50%', top: v ? '50%' : 0, width: v ? '100%' : 3, height: v ? 3 : '100%', background: `linear-gradient(${v ? 90 : 180}deg, transparent, ${T.a('primary', 0.7)}, transparent)`, display: v ? 'none' : 'block' }} />
      <Headline text="কিনুন · বিক্রি করুন" start={4} />
      {[{ p: L, label: 'কিনুন', ic: 'parcel', Screen: BuyScreen, d: 0 }, { p: R, label: 'বিক্রি করুন', ic: 'camera', Screen: SellScreen, d: 6 }].map(({ p, label, ic, Screen, d }) => {
        const k = prog(f, 4 + d, 22);
        return (
          <div key={label}>
            <At x={p.x} y={p.y - 330 * ps - 46} o={k}><Chip text={label} icon={ic} start={10 + d} /></At>
            <At x={p.x} y={p.y + (1 - k) * 60} s={ps * (0.9 + 0.1 * k)} o={k}><Phone><Screen f={f} /></Phone></At>
          </div>
        );
      })}
      <svg viewBox={`0 0 ${v ? 1080 : 1920} ${v ? 1920 : 1080}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        {pp > 0 && pp < 1 && (
          <g>
            {[0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((t, i) => pp > t && <circle key={i} cx={L.x + 20 + t * (v ? 170 : 420)} cy={L.y - 20 - Math.sin(t * Math.PI) * 150 - t * 40} r={6 - i * 0.6} fill={T.accent} opacity={0.6 - i * 0.08} />)}
            <g transform={`translate(${px} ${py}) rotate(${pp * 24})`} opacity={1 - Math.max(0, pp - 0.8) * 5}><Parcel s={0.9 - pp * 0.2} glow={1} /></g>
          </g>
        )}
        {f > 66 && Array.from({ length: 22 }, (_, i) => {
          const a = rnd('b' + i) * Math.PI * 2, d = 70 + rnd('d' + i) * 190 * burst;
          const x = R.x + 20 + Math.cos(a) * d, y = R.y + 120 + Math.sin(a) * d * 0.8 + burst * burst * 90;
          const leaf = i % 2 === 0;
          return leaf ? <ellipse key={i} cx={x} cy={y} rx="18" ry="9" fill={T.success} opacity={1 - burst} transform={`rotate(${a * 60} ${x} ${y})`} /> : <circle key={i} cx={x} cy={y} r="11" fill={T.accent} opacity={1 - burst} />;
        })}
      </svg>
      <Ripple x={L.x + 10} y={L.y + 220 * ps} start={28} r={80} />
      <div style={{ position: 'absolute', left: L.x + 30 + (f > 40 ? 0 : 0), top: L.y + 230 * ps, opacity: prog(f, 12, 10) * (1 - prog(f, 40, 8)) }}>
        <Cursor x={0} y={mix(80, 0, prog(f, 12, 16, E.inOut))} press={prog(f, 28, 3, (t) => t) * (1 - prog(f, 32, 5, (t) => t))} />
      </div>
    </AbsoluteFill>
  );
}

/* ---------------- 0:17-0:20  the haat canopy ---------------- */
export function Market() {
  const f = useCurrentFrame();
  const { v } = useLayout();
  const zoom = range(f, [0, 100], [v ? 2.0 : 1.5, 1.0], E.inOut);
  const unfurl = prog(f, 6, 34, E.enter);
  const icons = ['book', 'stethoscope', 'calculator', 'briefcase', 'flask', 'parcel', 'ruler', 'laptop', 'medical', 'book', 'briefcase', 'calculator'];
  const logoP = prog(f, 26, 22);
  const flare = Math.sin(Math.PI * prog(f, 40, 26, (t) => t));
  const cx = v ? 540 : 960, cy = v ? 620 : 470, rx = v ? 430 : 780, ry = v ? 330 : 270;
  const cols = [T.primary, T.accent, T.info, T.success];
  const scallops = v ? 9 : 16;
  return (
    <AbsoluteFill>
      <Campus mood="dusk" zoom={zoom} focus={{ x: 960, y: 720 }} />
      <Motes count={30} seed="mk" color="#ffd98a" />
      {/* canopy awning unfurling from the top, like the stall awning of the home search */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: v ? 150 : 130, transformOrigin: 'top', transform: `scaleY(${unfurl})` }}>
        <svg width="100%" height="100%" viewBox={`0 0 ${scallops * 120} 130`} preserveAspectRatio="none">
          {Array.from({ length: scallops }, (_, i) => <g key={i}><path d={`M${i * 120} 0 H${i * 120 + 120} V70 Q${i * 120 + 60} 130 ${i * 120} 70Z`} fill={i % 2 ? '#0f5c4c' : T.primary} /></g>)}
        </svg>
      </div>
      {icons.map((ic, i) => {
        const th = (i / icons.length) * Math.PI * 2 + f * 0.012;
        const x = cx + Math.cos(th) * rx, y = cy + Math.sin(th) * ry * 0.72 - (Math.sin(th) > 0 ? 0 : 0);
        const depth = (Math.sin(th) + 1) / 2;
        const p = prog(f, 8 + i * 2, 18);
        return (
          <At key={i} x={x} y={y} s={(0.7 + depth * 0.5) * p} o={p * (0.55 + depth * 0.45)} z={Math.round(depth * 10)}>
            <Glass radius={26} style={{ width: 120, height: 120, display: 'grid', placeItems: 'center' }}><Icon name={ic} size={66} color={cols[i % 4]} /></Glass>
          </At>
        );
      })}
      <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(520px at ${cx}px ${cy}px, rgba(255,226,160,${0.55 * flare}), transparent)`, mixBlendMode: 'screen' }} />
      <At x={cx} y={cy} s={mix(0.8, 1, logoP)} o={logoP} z={20}>
        <Glass radius={46} style={{ padding: '34px 56px' }}><LogoLockup size={v ? 160 : 170} draw={1} /></Glass>
      </At>
      <Headline text="সব বিশ্ববিদ্যালয় ও মেডিকেল কলেজের জন্য" start={40} size={v ? 70 : 60} y={v ? 860 : 740} />
    </AbsoluteFill>
  );
}
export { ArcadeMark };
