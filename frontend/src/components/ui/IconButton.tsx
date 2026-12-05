import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { MouseEventHandler } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { num } from '@/i18n';

/** A 44 px icon control. The name is real text (with the count when there is one), never only an icon.
 *  With `to` it is a link, otherwise a button. The badge bumps when its number changes (CSS: this sits in the header,
 *  which must not load framer-motion; see docs/07-UIUX.md "Motion"). */
export function IconButton({ label, icon: Icon, badge, onClick, to, className, ...aria }: {
  label: string; icon: LucideIcon; badge?: number; onClick?: MouseEventHandler<HTMLElement>; to?: string; className?: string;
  'aria-haspopup'?: 'dialog' | 'menu'; 'aria-expanded'?: boolean;
}) {
  const { t } = useTranslation();
  const count = badge && badge > 0 ? badge : 0;
  const inner = (
    <>
      <span className="sr-only">{count ? t('ui.withCount', { label, n: num(count) }) : label}</span>
      <Icon className="h-5 w-5" aria-hidden />
      {count > 0 && (
        <span
          key={count} aria-hidden
          className="anim-bump absolute right-0.5 top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-bold tabular-nums text-accent-fg"
        >
          {num(count)}
        </span>
      )}
    </>
  );
  const cls = clsx('icon-btn transition-colors duration-instant', className);
  return to
    ? <Link to={to} className={cls} onClick={onClick} {...aria}>{inner}</Link>
    : <button type="button" className={cls} onClick={onClick} {...aria}>{inner}</button>;
}
