import { clsx } from 'clsx';
import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { num, rating } from '@/i18n';

/** A read-only rating: one star, the value and the count. Nothing at all until someone has rated. */
export function Rating({ value, count, size = 'sm', className }: { value: number; count?: number; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useTranslation();
  if (!count) return null;
  return (
    <span role="img" aria-label={t('ui.ratingAria', { value: rating(value), count, n: num(count) })} className={clsx('inline-flex items-center gap-1 text-muted-fg', size === 'sm' ? 'text-xs' : 'text-sm', className)}>
      <Star className={clsx('fill-rating text-rating', size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4')} aria-hidden />
      <b className="font-semibold text-fg">{rating(value)}</b>
      <span>({num(count)})</span>
    </span>
  );
}
