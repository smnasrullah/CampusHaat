/**
 * The pictures of the "How it works" story: original SVG mock screens built from the design tokens (no screenshots, no
 * other brand). They carry no words of their own (bars stand for text, so nothing needs translating and no number is
 * made up); the step's title and explanation sit beside them. Only `transform` and `opacity` animate (compositor work).
 * `still`: the finished frame without motion, for reduced motion and for the printed-style step cards.
 */
import { motion, type TargetAndTransition } from 'framer-motion';
import type { ReactNode } from 'react';
import type { SceneName } from './flows';

const P = 'hsl(var(--primary))';
const SOFT = 'hsl(var(--primary-soft))';
const A = 'hsl(var(--accent))';
const INK = 'hsl(var(--fg))';
const CARD = 'hsl(var(--card))';
const BG = 'hsl(var(--bg))';
const LINE = 'hsl(var(--border))';
const MUTED = 'hsl(var(--muted))';
const OK = 'hsl(var(--success))';
const EASE = [0.2, 0, 0, 1] as const;

interface MoveProps { still: boolean; rest?: React.CSSProperties; initial?: TargetAndTransition; animate?: TargetAndTransition; transition?: object; origin?: [number, number]; children: ReactNode }

/** A group that animates, or just sits there when `still`. */
function G({ still, rest, initial, animate, transition, origin, children }: MoveProps) {
  if (still) return <g style={rest}>{children}</g>;
  return <motion.g initial={initial} animate={animate} transition={transition} style={origin ? { originX: origin[0], originY: origin[1] } : undefined}>{children}</motion.g>;
}

/** Fades and rises in, `i` places after the start. */
const Rise = ({ still, i = 0, children }: { still: boolean; i?: number; children: ReactNode }) => (
  <G still={still} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 * i, duration: 0.4, ease: EASE }}>{children}</G>
);
/** Grows from its left edge: a line of text being typed. */
const Type = ({ still, i = 0, children }: { still: boolean; i?: number; children: ReactNode }) => (
  <G still={still} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.3 + 0.3 * i, duration: 0.5, ease: EASE }} origin={[0, 0.5]}>{children}</G>
);
/** Pops in: a tick, a badge. */
const Pop = ({ still, delay = 0.6, children }: { still: boolean; delay?: number; children: ReactNode }) => (
  <G still={still} initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay, type: 'spring', stiffness: 380, damping: 18 }} origin={[0.5, 0.5]}>{children}</G>
);

const Bar = ({ x = 0, y = 0, w, h = 7, c = LINE, o = 1 }: { x?: number; y?: number; w: number; h?: number; c?: string; o?: number }) => <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={c} opacity={o} />;
const Tick = ({ x, y, c = OK }: { x: number; y: number; c?: string }) => <g transform={`translate(${x} ${y})`}><circle r="11" fill={c} /><path d="M-5 0l4 4 7-8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>;

/** A phone; the screen is 120 x 256, drawn from (0, 0). */
function Phone({ children }: { children: ReactNode }) {
  return (
    <g>
      <rect x="170" y="12" width="140" height="296" rx="24" fill={CARD} stroke={INK} strokeWidth="3" />
      <rect x="228" y="20" width="24" height="5" rx="2.5" fill={LINE} />
      <g transform="translate(180 36)"><rect width="120" height="256" rx="10" fill={BG} />{children}</g>
    </g>
  );
}
/** A laptop; the screen is 316 x 176. */
function Laptop({ children }: { children: ReactNode }) {
  return (
    <g>
      <rect x="70" y="40" width="340" height="200" rx="10" fill={CARD} stroke={INK} strokeWidth="3" />
      <path d="M44 254h392l-20 22H64z" fill={SOFT} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <g transform="translate(82 52)"><rect width="316" height="176" rx="6" fill={BG} />{children}</g>
    </g>
  );
}

type SceneProps = { still: boolean };

function Form({ still }: SceneProps) {
  return (
    <Phone>
      <Bar x={12} y={16} w={64} h={9} c={P} />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(0 ${42 + i * 44})`}>
          <rect x="12" width="96" height="30" rx="7" fill={CARD} stroke={LINE} strokeWidth="2" />
          <Type still={still} i={i}><Bar x={20} y={11} w={[58, 70, 46][i]} h={8} c={P} o={0.65} /></Type>
        </g>
      ))}
      <Rise still={still} i={4}><rect x="12" y="196" width="96" height="34" rx="9" fill={P} /><Bar x={38} y={209} w={44} h={8} c="hsl(var(--primary-fg))" /></Rise>
    </Phone>
  );
}

function Otp({ still }: SceneProps) {
  return (
    <Phone>
      <G still={still} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.45, ease: EASE }} origin={[0.5, 0.5]}>
        <path d="M60 24l32 11v26c0 22-14 36-32 44-18-8-32-22-32-44V35z" fill={SOFT} stroke={P} strokeWidth="3" strokeLinejoin="round" />
        <path d="M46 62l10 10 20-22" stroke={P} strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </G>
      <g transform="translate(6 124)">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i} transform={`translate(${i * 18} 0)`}>
            <rect width="15" height="22" rx="4" fill={CARD} stroke={LINE} strokeWidth="2" />
            <Pop still={still} delay={0.5 + i * 0.18}><circle cx="7.5" cy="11" r="3" fill={P} /></Pop>
          </g>
        ))}
      </g>
      <Rise still={still} i={5}><rect x="12" y="176" width="96" height="30" rx="9" fill={P} /></Rise>
      <Pop still={still} delay={1.7}><Tick x={60} y={232} /></Pop>
    </Phone>
  );
}

function Cards({ still, stock, select }: SceneProps & { stock?: boolean; select?: boolean }) {
  const cell = (i: number) => ({ x: 8 + (i % 2) * 56, y: 12 + Math.floor(i / 2) * 78 });
  return (
    <Phone>
      {[0, 1, 2, 3].map((i) => {
        const { x, y } = cell(i);
        const adding = stock && i === 3;
        return (
          <Rise key={i} still={still} i={i}>
            <g transform={`translate(${x} ${y})`} opacity={adding ? 0.55 : 1}>
              <rect width="48" height="68" rx="8" fill={CARD} stroke={select && i === 1 ? P : LINE} strokeWidth={select && i === 1 ? 3 : 2} strokeDasharray={adding ? '4 4' : undefined} />
              <rect x="5" y="5" width="38" height="30" rx="5" fill={i % 2 ? SOFT : MUTED} />
              <Bar x={6} y={43} w={34} h={5} />
              <Bar x={6} y={53} w={20} h={6} c={A} />
              {adding && <path d="M24 14v14M17 21h14" stroke={P} strokeWidth="3" strokeLinecap="round" />}
            </g>
          </Rise>
        );
      })}
      {select && <Pop still={still} delay={1.1}><Tick x={104} y={178} /></Pop>}
      <Rise still={still} i={5}><rect x="12" y="210" width="96" height="30" rx="9" fill={stock ? A : P} /></Rise>
    </Phone>
  );
}

function Order({ still, accepted }: SceneProps & { accepted?: boolean }) {
  return (
    <Phone>
      <Bar x={12} y={14} w={56} h={9} c={P} />
      <Rise still={still}>
        <rect x="8" y="40" width="104" height="104" rx="10" fill={CARD} stroke={LINE} strokeWidth="2" />
        <rect x="16" y="50" width="30" height="30" rx="6" fill={SOFT} />
        <Bar x={54} y={54} w={46} h={7} /><Bar x={54} y={68} w={30} h={6} c={A} />
        <Bar x={16} y={96} w={88} h={5} /><Bar x={16} y={108} w={64} h={5} />
        <rect x="16" y="122" width={accepted ? 48 : 40} height="14" rx="7" fill={accepted ? OK : A} />
      </Rise>
      <Pop still={still} delay={0.7}><Tick x={100} y={46} c={accepted ? OK : P} /></Pop>
      <Rise still={still} i={3}><rect x="12" y="176" width="44" height="30" rx="9" fill={P} /><rect x="64" y="176" width="44" height="30" rx="9" fill={CARD} stroke={LINE} strokeWidth="2" /></Rise>
    </Phone>
  );
}

function Offers({ still, mode }: SceneProps & { mode: 'list' | 'pick' | 'send' }) {
  const rows = [0, 1, 2];
  return (
    <Phone>
      <Bar x={12} y={14} w={56} h={9} c={P} />
      {rows.map((i) => {
        const chosen = mode === 'pick' && i === 1;
        const mine = mode === 'send' && i === 2;
        return (
          <G key={i} still={still} initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.22, duration: 0.4, ease: EASE }}>
            <g transform={`translate(8 ${40 + i * 56})`}>
              <rect width="104" height="48" rx="9" fill={chosen || mine ? SOFT : CARD} stroke={chosen || mine ? P : LINE} strokeWidth={chosen || mine ? 3 : 2} />
              <circle cx="20" cy="24" r="10" fill={MUTED} />
              <Bar x={36} y={14} w={36} h={6} /><Bar x={36} y={27} w={24} h={5} c={A} />
              <rect x="78" y="17" width="20" height="14" rx="7" fill={P} opacity=".85" />
            </g>
          </G>
        );
      })}
      {mode === 'pick' && <Pop still={still} delay={1.1}><Tick x={106} y={90} /></Pop>}
      {mode === 'send' && <Pop still={still} delay={1.1}><path d="M92 228l-4-6 14-14-26 8 6 4z" fill={A} /></Pop>}
    </Phone>
  );
}

function Pay({ still }: SceneProps) {
  return (
    <Laptop>
      <Bar x={16} y={14} w={70} h={9} c={P} />
      <Rise still={still}>
        <rect x="16" y="40" width="136" height="110" rx="10" fill={CARD} stroke={LINE} strokeWidth="2" />
        <Bar x={28} y={54} w={60} h={7} /><rect x="28" y="72" width="112" height="26" rx="6" fill={BG} stroke={LINE} strokeWidth="2" />
        <Type still={still} i={1}><Bar x={36} y={81} w={72} h={8} c={P} o={0.65} /></Type>
        <rect x="28" y="108" width="52" height="26" rx="7" fill={P} />
      </Rise>
      <Rise still={still} i={3}>
        <rect x="170" y="40" width="130" height="110" rx="10" fill={SOFT} stroke={P} strokeWidth="2" />
        <circle cx="200" cy="72" r="14" fill={CARD} stroke={P} strokeWidth="3" /><path d="M193 72l5 5 9-10" stroke={P} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <Bar x={222} y={64} w={60} h={7} c={P} o={0.7} /><Bar x={222} y={78} w={40} h={6} />
        <Bar x={184} y={104} w={100} h={6} /><Bar x={184} y={118} w={72} h={6} />
      </Rise>
      <G still={still} initial={{ x: 0, opacity: 0 }} animate={{ x: [0, 24, 24], opacity: [0, 1, 1] }} transition={{ delay: 1.1, duration: 1.1, ease: EASE }} rest={{ transform: 'translate(24px)' }}>
        <path d="M148 94h32m0 0l-8-7m8 7l-8 7" stroke={A} strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </G>
    </Laptop>
  );
}

function Check({ still }: SceneProps) {
  return (
    <Phone>
      <Rise still={still}>
        <rect x="8" y="30" width="104" height="96" rx="12" fill={CARD} stroke={LINE} strokeWidth="2" />
        <circle cx="34" cy="62" r="14" fill={MUTED} /><Bar x={56} y={54} w={44} h={7} /><Bar x={56} y={68} w={30} h={6} c={A} />
        <Bar x={20} y={96} w={80} h={6} /><Bar x={20} y={110} w={56} h={6} />
      </Rise>
      <G still={still} initial={{ scale: 2.2, opacity: 0, rotate: -18 }} animate={{ scale: 1, opacity: 1, rotate: -8 }} transition={{ delay: 0.7, type: 'spring', stiffness: 260, damping: 16 }} origin={[0.5, 0.5]} rest={{ transform: 'rotate(-8deg)', transformBox: 'fill-box', transformOrigin: 'center' }}>
        <circle cx="76" cy="150" r="34" fill="none" stroke={OK} strokeWidth="5" /><path d="M60 150l12 12 22-26" stroke={OK} strokeWidth="7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </G>
    </Phone>
  );
}

function MapScene({ still }: SceneProps) {
  const route = 'M44 232 C70 190 40 170 70 140 S 110 110 84 70 S 100 48 90 36';
  return (
    <Phone>
      <rect width="120" height="256" fill={SOFT} opacity=".7" />
      <path d="M0 180h120M0 120h120M40 0v256M82 0v256" stroke={CARD} strokeWidth="9" />
      <path d={route} stroke={P} strokeWidth="4" strokeDasharray="2 8" strokeLinecap="round" fill="none" />
      <g transform="translate(90 34)"><path d="M0 0c-9-12-14-18-14-26a14 14 0 0 1 28 0c0 8-5 14-14 26z" fill={A} /><circle cy="-26" r="5" fill={CARD} /></g>
      <g transform="translate(44 232)"><rect x="-9" y="-9" width="18" height="18" rx="4" fill={P} /></g>
      <G still={still} initial={{ x: 0, y: 0 }} animate={{ x: [0, 26, -4, 26, 40, 46], y: [0, -42, -72, -112, -170, -196] }} transition={{ duration: 4.4, ease: 'linear', repeat: Infinity, repeatType: 'reverse', repeatDelay: 0.6 }} rest={{ transform: 'translate(-4px, -72px)' }}>
        <g transform="translate(44 232)"><circle r="13" fill={CARD} stroke={INK} strokeWidth="3" /><rect x="-6" y="-6" width="12" height="12" rx="2" fill={A} stroke={INK} strokeWidth="2" /></g>
      </G>
    </Phone>
  );
}

function Receive({ still }: SceneProps) {
  return (
    <Phone>
      <G still={still} initial={{ y: -60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 160, damping: 14 }}>
        <path d="M18 84l42-18 42 18v52l-42 20-42-20z" fill={SOFT} stroke={P} strokeWidth="3" strokeLinejoin="round" />
        <path d="M18 84l42 18 42-18M60 102v54" stroke={P} strokeWidth="3" fill="none" />
        <path d="M39 75l42 18" stroke={A} strokeWidth="6" strokeLinecap="round" />
      </G>
      <Pop still={still} delay={0.9}><Tick x={92} y={70} /></Pop>
      <Rise still={still} i={5}><rect x="12" y="192" width="96" height="34" rx="9" fill={P} /></Rise>
    </Phone>
  );
}

function Stars({ still }: SceneProps) {
  const star = 'M0-14l4 9 10 1-7.500 6.500 2.500 9.500L0 7l-9 5.500 2.500-9.500L-14-4l10-1z';
  return (
    <Phone>
      <Rise still={still}><rect x="8" y="34" width="104" height="70" rx="12" fill={CARD} stroke={LINE} strokeWidth="2" /><circle cx="34" cy="68" r="16" fill={MUTED} /><Bar x={58} y={58} w={44} h={7} /><Bar x={58} y={72} w={30} h={6} c={A} /></Rise>
      <g transform="translate(16 140)">
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i} transform={`translate(${12 + i * 24} 12)`}>
            <path d={star} fill={MUTED} />
            <Pop still={still} delay={0.5 + i * 0.2}><path d={star} fill={A} /></Pop>
          </g>
        ))}
      </g>
      <Rise still={still} i={4}><rect x="12" y="188" width="96" height="40" rx="9" fill={CARD} stroke={LINE} strokeWidth="2" /><Bar x={22} y={200} w={70} h={6} /><Bar x={22} y={214} w={44} h={6} /></Rise>
    </Phone>
  );
}

function Post({ still, step }: SceneProps & { step: 'post' | 'proposals' | 'hire' | 'work' }) {
  return (
    <Laptop>
      <Bar x={16} y={14} w={80} h={9} c={P} />
      {step === 'post' && (
        <Rise still={still}>
          <rect x="16" y="38" width="190" height="124" rx="10" fill={CARD} stroke={LINE} strokeWidth="2" />
          <Bar x={28} y={52} w={110} h={9} c={P} o={0.8} /><Bar x={28} y={72} w={150} h={6} /><Bar x={28} y={86} w={132} h={6} />
          <rect x="28" y="106" width="52" height="16" rx="8" fill={A} /><rect x="86" y="106" width="52" height="16" rx="8" fill={SOFT} stroke={P} strokeWidth="2" />
          <rect x="28" y="132" width="70" height="20" rx="8" fill={P} />
          <circle cx="250" cy="72" r="26" fill={SOFT} stroke={P} strokeWidth="3" /><path d="M238 72h24M250 60v24" stroke={P} strokeWidth="4" strokeLinecap="round" />
        </Rise>
      )}
      {step === 'proposals' && [0, 1, 2].map((i) => (
        <G key={i} still={still} initial={{ opacity: 0, x: 60 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.28, duration: 0.45, ease: EASE }}>
          <g transform={`translate(16 ${38 + i * 44})`}>
            <rect width="284" height="36" rx="9" fill={CARD} stroke={LINE} strokeWidth="2" /><circle cx="22" cy="18" r="10" fill={MUTED} />
            <Bar x={42} y={11} w={90} h={6} /><Bar x={42} y={22} w={140} h={5} /><rect x="214" y="9" width="58" height="18" rx="9" fill={A} opacity=".9" />
          </g>
        </G>
      ))}
      {step === 'hire' && (
        <>
          <Rise still={still}><rect x="16" y="38" width="284" height="36" rx="9" fill={SOFT} stroke={P} strokeWidth="3" /><circle cx="38" cy="56" r="10" fill={MUTED} /><Bar x={58} y={49} w={90} h={6} /><Bar x={58} y={60} w={140} h={5} /></Rise>
          <Pop still={still} delay={0.7}><rect x="214" y="47" width="70" height="18" rx="9" fill={P} /></Pop>
          <Rise still={still} i={3}><rect x="16" y="92" width="284" height="64" rx="10" fill={CARD} stroke={LINE} strokeWidth="2" /><path d="M32 112h26a8 8 0 0 1 8 8v8a8 8 0 0 1-8 8H44l-8 7v-7h-4a8 8 0 0 1-8-8v-8a8 8 0 0 1 8-8z" fill={SOFT} stroke={P} strokeWidth="2" /><Bar x={84} y={112} w={120} h={6} /><Bar x={84} y={126} w={90} h={6} /></Rise>
        </>
      )}
      {step === 'work' && (
        <>
          {[0, 1, 2].map((i) => (
            <Rise key={i} still={still} i={i}>
              <g transform={`translate(16 ${38 + i * 46})`}>
                <rect width="284" height="38" rx="9" fill={CARD} stroke={LINE} strokeWidth="2" />
                <Bar x={16} y={10} w={110} h={6} /><Bar x={16} y={22} w={70} h={5} c={A} />
                <rect x="190" y="9" width="80" height="20" rx="10" fill={i === 0 ? OK : i === 1 ? P : MUTED} opacity={i === 2 ? 1 : 0.9} />
              </g>
            </Rise>
          ))}
          <Pop still={still} delay={0.9}><Tick x={284} y={56} /></Pop>
        </>
      )}
    </Laptop>
  );
}

function IdCard({ still }: SceneProps) {
  return (
    <Phone>
      <Rise still={still}>
        <rect x="8" y="48" width="104" height="68" rx="9" fill={CARD} stroke={P} strokeWidth="3" />
        <rect x="16" y="58" width="26" height="30" rx="4" fill={MUTED} /><Bar x={50} y={60} w={50} h={6} /><Bar x={50} y={72} w={38} h={5} /><Bar x={50} y={83} w={44} h={5} /><Bar x={16} y={98} w={84} h={5} c={A} />
      </Rise>
      <G still={still} initial={{ y: 0 }} animate={{ y: [0, 70, 0] }} transition={{ duration: 2.4, ease: 'easeInOut', repeat: Infinity, delay: 0.6 }} rest={{ transform: 'translateY(30px)' }}>
        <rect x="4" y="46" width="112" height="4" rx="2" fill={P} opacity=".8" />
      </G>
      <Pop still={still} delay={1.2}><Tick x={98} y={146} /></Pop>
      <Rise still={still} i={4}><rect x="12" y="190" width="96" height="30" rx="9" fill={P} opacity=".35" /></Rise>
    </Phone>
  );
}

function Rules({ still }: SceneProps) {
  return (
    <Phone>
      <Bar x={12} y={14} w={56} h={9} c={P} />
      <Rise still={still}>
        <rect x="8" y="36" width="104" height="170" rx="9" fill={CARD} stroke={LINE} strokeWidth="2" />
        {[0, 1, 2, 3].map((i) => (
          <g key={i} transform={`translate(18 ${52 + i * 36})`}>
            <rect width="16" height="16" rx="4" fill={BG} stroke={LINE} strokeWidth="2" />
            <Pop still={still} delay={0.6 + i * 0.4}><path d="M3 8l4 4 7-8" stroke={OK} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></Pop>
            <Bar x={26} y={2} w={52} h={6} /><Bar x={26} y={13} w={36} h={5} />
          </g>
        ))}
      </Rise>
    </Phone>
  );
}

function Requests({ still }: SceneProps) {
  return (
    <Phone>
      <Bar x={12} y={14} w={56} h={9} c={P} />
      {[0, 1, 2].map((i) => (
        <Rise key={i} still={still} i={i}>
          <g transform={`translate(8 ${38 + i * 66})`}>
            <rect width="104" height="58" rx="9" fill={CARD} stroke={LINE} strokeWidth="2" />
            <rect x="8" y="8" width="26" height="26" rx="5" fill={i === 1 ? SOFT : MUTED} /><Bar x={42} y={11} w={46} h={6} /><Bar x={42} y={23} w={30} h={5} c={A} />
            <rect x="8" y="40" width="30" height="11" rx="5.500" fill={P} opacity=".85" /><path d="M44 45h14" stroke={LINE} strokeWidth="3" strokeLinecap="round" /><rect x="64" y="40" width="30" height="11" rx="5.500" fill={P} opacity=".85" />
          </g>
        </Rise>
      ))}
    </Phone>
  );
}

function Payout({ still }: SceneProps) {
  return (
    <Laptop>
      <Bar x={16} y={14} w={70} h={9} c={P} />
      <Rise still={still}><rect x="16" y="40" width="130" height="110" rx="10" fill={SOFT} stroke={P} strokeWidth="2" /><circle cx="46" cy="76" r="16" fill={CARD} stroke={P} strokeWidth="3" /><Bar x={72} y={68} w={58} h={7} c={P} o={0.7} /><Bar x={72} y={82} w={40} h={6} /><Bar x={28} y={112} w={100} h={7} /><Bar x={28} y={128} w={72} h={6} /></Rise>
      <g transform="translate(176 56)">
        {[0, 1, 2].map((i) => (
          <G key={i} still={still} initial={{ x: -50, opacity: 0 }} animate={{ x: [-50, 40, 40], opacity: [0, 1, 0] }} transition={{ delay: 0.6 + i * 0.5, duration: 1.4, ease: EASE, repeat: Infinity, repeatDelay: 0.6 }} rest={{ transform: `translate(${i * 10}px)`, opacity: 1 }}>
            <circle cy={i * 22} r="9" fill={A} stroke={INK} strokeWidth="2" />
          </G>
        ))}
      </g>
      <Rise still={still} i={2}><rect x="206" y="40" width="94" height="110" rx="10" fill={CARD} stroke={LINE} strokeWidth="2" /><rect x="220" y="58" width="66" height="40" rx="8" fill={BG} stroke={P} strokeWidth="2" /><Bar x={228} y={72} w={50} h={7} c={P} o={0.65} /><rect x="220" y="110" width="66" height="26" rx="8" fill={P} /></Rise>
    </Laptop>
  );
}

function Chat({ still }: SceneProps) {
  return (
    <Phone>
      <Bar x={12} y={14} w={56} h={9} c={P} />
      <Rise still={still}><path d="M14 44h60a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H36l-12 10V82h-10a8 8 0 0 1-8-8V52a8 8 0 0 1 8-8z" fill={CARD} stroke={LINE} strokeWidth="2" /><Bar x={22} y={56} w={44} h={6} /><Bar x={22} y={68} w={30} h={6} /></Rise>
      <G still={still} initial={{ opacity: 0, y: 20, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 0.8, type: 'spring', stiffness: 220, damping: 16 }} origin={[1, 1]}>
        <path d="M48 112h58a8 8 0 0 1 8 8v26a8 8 0 0 1-8 8h-6v12l-14-12H48a8 8 0 0 1-8-8v-26a8 8 0 0 1 8-8z" fill={P} />
        <Bar x={52} y={124} w={46} h={7} c="hsl(var(--primary-fg))" /><Bar x={52} y={138} w={32} h={6} c="hsl(var(--primary-fg))" o={0.8} />
      </G>
      <Pop still={still} delay={1.4}><Tick x={100} y={204} /></Pop>
    </Phone>
  );
}

/** The picture of one step. */
export function Scene({ name, still = false }: { name: SceneName; still?: boolean }) {
  switch (name) {
    case 'form': return <Form still={still} />;
    case 'otp': return <Otp still={still} />;
    case 'browse': return <Cards still={still} select />;
    case 'stock': return <Cards still={still} stock />;
    case 'order': return <Order still={still} />;
    case 'accept': return <Order still={still} accepted />;
    case 'offers': return <Offers still={still} mode="list" />;
    case 'pick': return <Offers still={still} mode="pick" />;
    case 'send': return <Offers still={still} mode="send" />;
    case 'pay': return <Pay still={still} />;
    case 'check': return <Check still={still} />;
    case 'map': return <MapScene still={still} />;
    case 'receive': return <Receive still={still} />;
    case 'stars': return <Stars still={still} />;
    case 'post': return <Post still={still} step="post" />;
    case 'proposals': return <Post still={still} step="proposals" />;
    case 'hire': return <Post still={still} step="hire" />;
    case 'work': return <Post still={still} step="work" />;
    case 'id': return <IdCard still={still} />;
    case 'rules': return <Rules still={still} />;
    case 'requests': return <Requests still={still} />;
    case 'payout': return <Payout still={still} />;
    case 'chat': return <Chat still={still} />;
  }
}

/** The stage the scene sits on: soft shapes that drift a little (parallax) behind it. */
export function Backdrop({ still }: { still: boolean }) {
  return (
    <g aria-hidden>
      <G still={still} initial={{ x: -14 }} animate={{ x: 14 }} transition={{ duration: 7, ease: 'easeInOut', repeat: Infinity, repeatType: 'reverse' }}>
        <circle cx="70" cy="70" r="64" fill={SOFT} opacity=".8" /><circle cx="420" cy="250" r="80" fill={A} opacity=".14" />
      </G>
      <G still={still} initial={{ y: 8 }} animate={{ y: -8 }} transition={{ duration: 5, ease: 'easeInOut', repeat: Infinity, repeatType: 'reverse' }}>
        <path d="M18 300V260a22 22 0 0 1 44 0v40zM400 120V90a22 22 0 0 1 44 0v30z" fill={P} opacity=".12" />
      </G>
    </g>
  );
}
