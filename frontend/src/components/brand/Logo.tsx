import { clsx } from 'clsx';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useEffectsEnabled } from '@/lib/effects';

/** The Arcade mark: three canopy arches, a row of haat stalls and a university arcade; the middle one (amber) is yours.
 *  The gaps are cut out with a mask, so the mark sits on any background and follows the theme and the role skin.
 *  Internal on purpose: the only way to put the brand on a screen is `<Logo>` (`brand.test.ts` enforces it). */
function ArcadeMark({ className, inverse }: { className?: string; inverse?: boolean }) {
  const id = 'arc' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden focusable="false">
      <defs>
        <mask id={`${id}-ring`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="#fff" />
          <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="#000" stroke="#000" strokeWidth="3" />
        </mask>
        <mask id={`${id}-door`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="#fff" />
          <path d="M26 54V36a6 6 0 0 1 12 0v18Z" fill="#000" />
        </mask>
      </defs>
      <g mask={`url(#${id}-ring)`} fill={inverse ? 'hsl(var(--primary-fg))' : 'hsl(var(--primary))'}>
        <path d="M6 54V36a12 12 0 0 1 24 0v18Z" />
        <path d="M34 54V36a12 12 0 0 1 24 0v18Z" />
      </g>
      <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="hsl(var(--accent))" mask={`url(#${id}-door)`} />
    </svg>
  );
}

/** Mark sizes in px: 16 (inline), 32 (toolbars), 36 (headers, the default), 64 (hero, splash). */
const MARK = { sm: 'h-4 w-4', md: 'h-8 w-8', lg: 'h-9 w-9', xl: 'h-16 w-16' } as const;

export type LogoVariant = 'full' | 'mark' | 'wordmark';
export interface LogoProps {
  to?: string;
  /** `full` mark + name, `mark` the mark only (the name is still read out), `wordmark` the name only. */
  variant?: LogoVariant;
  /** Alias of `variant="mark"`, kept for the existing call sites. */
  compact?: boolean;
  size?: keyof typeof MARK;
  /** The mark pops in once on mount. Ignored with reduced motion or the "Reduce effects" switch. */
  animated?: boolean;
  /** For surfaces filled with the primary colour (auth side panel): the arches use the on-primary colour. */
  inverse?: boolean;
  className?: string;
}

/** The one way to render the CampusHaat logo: a link home. */
export function Logo({ to = '/', variant = 'full', compact, size = 'lg', animated, inverse, className }: LogoProps) {
  const { t } = useTranslation();
  const effects = useEffectsEnabled();
  const v: LogoVariant = compact ? 'mark' : variant;
  return (
    <Link to={to} data-brand-logo={v} className={clsx('flex min-h-11 shrink-0 items-center gap-2', className)}>
      {v !== 'wordmark' && <ArcadeMark className={clsx(MARK[size], animated && effects && 'anim-pop')} inverse={inverse} />}
      <span className={clsx('flex flex-col leading-none', v === 'mark' && 'sr-only')}>
        <span className="text-lg font-semibold tracking-[-0.03em]" lang="en">{t('app.wordmark')}</span>
        <span className={clsx('mt-0.5 font-bn text-[11px] font-semibold', inverse ? 'opacity-80' : 'text-muted-fg')} aria-hidden>ক্যাম্পাসহাট</span>
      </span>
    </Link>
  );
}
