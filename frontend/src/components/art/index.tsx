/**
 * Original illustrations, drawn here in SVG (nothing copied, no photo, no other brand): category tiles, empty states,
 * the sign-in side panel and the 404 page. They use only the colour tokens, so they follow the theme and the role skin,
 * and they are decorative (`aria-hidden`): the words next to them carry the meaning.
 */
import { clsx } from 'clsx';

const P = 'hsl(var(--primary))';
const SOFT = 'hsl(var(--primary-soft))';
const A = 'hsl(var(--accent))';
const INK = 'hsl(var(--fg))';
const CARD = 'hsl(var(--card))';
const LINE = 'hsl(var(--border))';

function Svg({ className, children, box = '0 0 96 72' }: { className?: string; children: React.ReactNode; box?: string }) {
  return <svg viewBox={box} className={className} aria-hidden focusable="false" fill="none" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

export type CategoryKind = 'books' | 'medical' | 'engineering' | 'instruments' | 'jobs' | 'generic';

/** The art for a category slug of the reference data (children included), or the generic stall. */
export function categoryKind(slug: string | undefined): CategoryKind {
  if (!slug) return 'generic';
  if (slug.startsWith('medical')) return 'medical';
  if (slug.startsWith('engineering') || slug === 'electronics-components' || slug === 'architecture-tools') return 'engineering';
  if (slug === 'jobs') return 'jobs';
  if (slug === 'instruments' || slug === 'calculators' || slug === 'lab-science-equipment' || slug === 'musical-instruments' || slug === 'stationery-others') return 'instruments';
  if (slug === 'books' || slug.endsWith('-books') || slug === 'textbooks' || slug === 'novels-general' || slug === 'admission-test-prep' || slug === 'question-banks-notes') return 'books';
  return 'generic';
}

export function CategoryArt({ kind, className }: { kind: CategoryKind; className?: string }) {
  const c = clsx('h-16 w-auto', className);
  switch (kind) {
    case 'books':
      return (
        <Svg className={c}>
          <rect x="14" y="16" width="14" height="46" rx="2" fill={P} />
          <rect x="30" y="24" width="12" height="38" rx="2" fill={A} />
          <rect x="44" y="12" width="15" height="50" rx="2" fill={SOFT} stroke={P} strokeWidth="2" />
          <path d="M18 24h6M18 30h6M48 20h7M48 26h7" stroke={CARD} strokeWidth="2" />
          <path d="M61 62l8-38 13 3-8 36z" fill={CARD} stroke={INK} strokeWidth="2" />
          <path d="M8 63h80" stroke={INK} strokeWidth="2.5" />
        </Svg>
      );
    case 'medical':
      return (
        <Svg className={c}>
          <rect x="22" y="8" width="52" height="56" rx="8" fill={SOFT} stroke={P} strokeWidth="2" />
          <rect x="38" y="4" width="20" height="9" rx="3" fill={P} />
          <path d="M48 24v14M41 31h14" stroke={A} strokeWidth="5" />
          <path d="M30 51h8l3-6 5 11 4-8 3 3h13" stroke={P} strokeWidth="2.5" />
        </Svg>
      );
    case 'engineering':
      return (
        <Svg className={c}>
          <circle cx="38" cy="34" r="17" stroke={P} strokeWidth="7" strokeDasharray="6.2 5.3" />
          <circle cx="38" cy="34" r="12" fill={SOFT} stroke={P} strokeWidth="3" />
          <circle cx="38" cy="34" r="4" fill={A} />
          <path d="M60 18l22 40H58z" fill={CARD} stroke={INK} strokeWidth="2.5" />
          <path d="M65 51h12M68 44h6" stroke={A} strokeWidth="2.5" />
        </Svg>
      );
    case 'instruments':
      return (
        <Svg className={c}>
          <rect x="22" y="8" width="38" height="56" rx="6" fill={CARD} stroke={P} strokeWidth="2.5" />
          <rect x="28" y="14" width="26" height="11" rx="2" fill={SOFT} stroke={P} strokeWidth="1.5" />
          {[0, 1, 2].flatMap((r) => [0, 1, 2].map((q) => <rect key={`${r}${q}`} x={29 + q * 9} y={31 + r * 10} width="7" height="7" rx="1.5" fill={r === 2 && q === 2 ? A : P} />))}
          <path d="M72 12l-9 28M72 12l9 28M66 31h12" stroke={INK} strokeWidth="2.5" />
          <circle cx="72" cy="11" r="3" fill={A} />
        </Svg>
      );
    case 'jobs':
      return (
        <Svg className={c}>
          <path d="M36 22v-6a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v6" stroke={INK} strokeWidth="2.5" />
          <rect x="14" y="22" width="68" height="40" rx="6" fill={P} />
          <path d="M14 38h68" stroke={CARD} strokeWidth="2" opacity=".6" />
          <rect x="42" y="33" width="12" height="11" rx="2" fill={A} />
        </Svg>
      );
    default:
      return (
        <Svg className={c}>
          <path d="M12 62V30a14 14 0 0 1 28 0v32zM44 62V30a14 14 0 0 1 28 0v32z" fill={P} opacity=".9" />
          <path d="M26 62V22a14 14 0 0 1 28 0v40z" fill={A} />
          <path d="M8 63h80" stroke={INK} strokeWidth="2.5" />
        </Svg>
      );
  }
}

export type EmptyKind = 'box' | 'search' | 'chat' | 'cart';

/** For `<EmptyState art>`: a quiet picture above "nothing here yet". */
export function EmptyArt({ kind, className }: { kind: EmptyKind; className?: string }) {
  const c = clsx('h-20 w-auto', className);
  switch (kind) {
    case 'search':
      return (
        <Svg className={c}>
          <rect x="12" y="10" width="46" height="8" rx="4" fill={SOFT} />
          <rect x="12" y="24" width="34" height="8" rx="4" fill={SOFT} />
          <rect x="12" y="38" width="40" height="8" rx="4" fill={SOFT} />
          <circle cx="62" cy="38" r="16" fill={CARD} stroke={P} strokeWidth="4" />
          <path d="M74 50l12 12" stroke={A} strokeWidth="6" />
        </Svg>
      );
    case 'chat':
      return (
        <Svg className={c}>
          <path d="M14 14h44a6 6 0 0 1 6 6v18a6 6 0 0 1-6 6H34l-10 9v-9h-10a6 6 0 0 1-6-6V20a6 6 0 0 1 6-6z" fill={SOFT} stroke={P} strokeWidth="2.5" />
          <path d="M24 26h28M24 34h18" stroke={P} strokeWidth="2.5" />
          <path d="M64 36h18a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6h-4v8l-9-8H64a6 6 0 0 1-6-6V42a6 6 0 0 1 6-6z" fill={A} />
        </Svg>
      );
    case 'cart':
      return (
        <Svg className={c}>
          <path d="M8 12h12l8 34h40l8-26H24" stroke={P} strokeWidth="3.5" />
          <path d="M30 20l4 22h30l5-22z" fill={SOFT} />
          <circle cx="34" cy="58" r="5" fill={INK} />
          <circle cx="64" cy="58" r="5" fill={INK} />
          <path d="M44 28h12" stroke={A} strokeWidth="4" />
        </Svg>
      );
    default:
      return (
        <Svg className={c}>
          <path d="M14 30l34-14 34 14v28L48 70 14 58z" fill={SOFT} stroke={P} strokeWidth="2.5" />
          <path d="M14 30l34 14 34-14M48 44v26" stroke={P} strokeWidth="2.5" />
          <path d="M30 22l34 14" stroke={A} strokeWidth="5" />
        </Svg>
      );
  }
}

/** The 404 page: the arcade with one stall missing, and a parcel that went astray. */
export function NotFoundArt({ className }: { className?: string }) {
  return (
    <Svg className={clsx('h-40 w-auto', className)} box="0 0 160 112">
      <path d="M14 98V56a18 18 0 0 1 36 0v42z" fill={P} />
      <path d="M110 98V56a18 18 0 0 1 36 0v42z" fill={P} />
      <path d="M62 98V40a18 18 0 0 1 36 0v58z" stroke={A} strokeWidth="4" strokeDasharray="2 9" />
      <path d="M6 99h148" stroke={INK} strokeWidth="3" />
      <g transform="rotate(-14 80 70)">
        <rect x="64" y="56" width="32" height="26" rx="3" fill={CARD} stroke={INK} strokeWidth="2.5" />
        <path d="M64 66h32M80 56v10" stroke={INK} strokeWidth="2.5" />
        <rect x="84" y="70" width="8" height="6" rx="1" fill={A} />
      </g>
      <path d="M80 24c0-5 3-8 8-8s7 3 7 7c0 7-8 7-8 14" stroke={LINE} strokeWidth="5" />
      <circle cx="87" cy="45" r="3" fill={LINE} />
    </Svg>
  );
}

/** The sign-in side panel: arcades, books and a lamp, drawn in the on-primary colour. */
export function AuthPanelArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 120" className={className} aria-hidden focusable="false" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g fill="currentColor" opacity=".16">
        <path d="M10 112V62a28 28 0 0 1 56 0v50zM74 112V62a28 28 0 0 1 56 0v50zM138 112V62a28 28 0 0 1 56 0v50zM202 112V62a28 28 0 0 1 56 0v50z" />
      </g>
      <path d="M266 112V54a24 24 0 0 1 48 0v58z" fill="hsl(var(--accent))" />
      <path d="M278 112V66a12 12 0 0 1 24 0v46z" fill="hsl(var(--primary))" />
      <path d="M4 113h312" stroke="currentColor" strokeWidth="3" opacity=".6" />
      <g fill="currentColor" opacity=".55"><rect x="30" y="86" width="9" height="26" rx="1.5" /><rect x="41" y="92" width="8" height="20" rx="1.5" /><rect x="94" y="88" width="9" height="24" rx="1.5" /><rect x="158" y="84" width="10" height="28" rx="1.5" /><rect x="170" y="94" width="8" height="18" rx="1.5" /></g>
      <circle cx="44" cy="22" r="2.5" fill="currentColor" opacity=".7" /><circle cx="120" cy="14" r="2" fill="currentColor" opacity=".5" /><circle cx="214" cy="26" r="2.5" fill="currentColor" opacity=".6" />
    </svg>
  );
}
