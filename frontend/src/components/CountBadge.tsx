import { clsx } from 'clsx';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';

export const MAX_SHOWN = 99;
/** The number drawn on a badge: never wider than "99+". */
export const capCount = (n: number): string => (n > MAX_SHOWN ? `${MAX_SHOWN}+` : String(n));

/**
 * A count on a menu item or a top-bar icon. The eye sees at most "99+"; a screen reader hears the real number in words
 * ("150 waiting", or the `label` given). It pops when the number changes (a new key replays the animation); reduced
 * motion and "Reduce effects" turn the pop off globally (index.css).
 */
export function CountBadge({ n, label, className, size = 'md' }: { n: number; label?: string; className?: string; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  if (!(n > 0)) return null;
  const shown = n > MAX_SHOWN ? `${num(MAX_SHOWN)}+` : num(n);
  return (
    <span key={n} data-count={n} className={clsx('anim-bump grid place-items-center rounded-full bg-danger font-bold tabular-nums leading-none text-danger-fg',
      size === 'sm' ? 'h-4 min-w-4 px-1 text-[10px]' : 'h-5 min-w-5 px-1.5 text-[11px]', className)}>
      <span aria-hidden>{shown}</span>
      <span className="sr-only">{label ?? t('nav.waiting', { n: num(n) })}</span>
    </span>
  );
}
