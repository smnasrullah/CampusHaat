import { clsx } from 'clsx';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

/** The Arcade mark: three canopy arches, a row of haat stalls and a university arcade; the middle one (amber) is yours.
 *  The gaps are cut out with a mask, so the mark sits on any background and follows the theme and the role skin. */
export function ArcadeMark({ className }: { className?: string }) {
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
      <g mask={`url(#${id}-ring)`} fill="hsl(var(--primary))">
        <path d="M6 54V36a12 12 0 0 1 24 0v18Z" />
        <path d="M34 54V36a12 12 0 0 1 24 0v18Z" />
      </g>
      <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="hsl(var(--accent))" mask={`url(#${id}-door)`} />
    </svg>
  );
}

/** Mark + wordmark, a link home. `compact`: the mark only (the name is still read out). */
export function Logo({ to = '/', compact, className }: { to?: string; compact?: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <Link to={to} className={clsx('flex min-h-11 shrink-0 items-center gap-2', className)}>
      <ArcadeMark className="h-9 w-9" />
      <span className={clsx('flex flex-col leading-none', compact && 'sr-only')}>
        <span className="text-lg font-semibold tracking-[-0.03em]" lang="en">{t('app.wordmark')}</span>
        <span className="mt-0.5 font-bn text-[11px] font-semibold text-muted-fg" aria-hidden>ক্যাম্পাসহাট</span>
      </span>
    </Link>
  );
}
