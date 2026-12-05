import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import type { MouseEventHandler } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { num } from '@/i18n';
import { bump, useMotion } from '@/lib/motion';

/** A 44 px icon control. The name is real text (with the count when there is one), never only an icon.
 *  With `to` it is a link, otherwise a button. The badge bumps when its number changes. */
export function IconButton({ label, icon: Icon, badge, onClick, to, className, ...aria }: {
  label: string; icon: LucideIcon; badge?: number; onClick?: MouseEventHandler<HTMLElement>; to?: string; className?: string;
  'aria-haspopup'?: 'dialog' | 'menu'; 'aria-expanded'?: boolean;
}) {
  const { t } = useTranslation();
  const { v } = useMotion();
  const count = badge && badge > 0 ? badge : 0;
  const inner = (
    <>
      <span className="sr-only">{count ? t('ui.withCount', { label, n: num(count) }) : label}</span>
      <Icon className="h-5 w-5" aria-hidden />
      {count > 0 && (
        <motion.span
          key={count} variants={v(bump)} initial="idle" animate="active" aria-hidden
          className="absolute right-0.5 top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-bold tabular-nums text-accent-fg"
        >
          {num(count)}
        </motion.span>
      )}
    </>
  );
  const cls = clsx('icon-btn transition-colors duration-instant', className);
  return to
    ? <Link to={to} className={cls} onClick={onClick} {...aria}>{inner}</Link>
    : <button type="button" className={cls} onClick={onClick} {...aria}>{inner}</button>;
}
