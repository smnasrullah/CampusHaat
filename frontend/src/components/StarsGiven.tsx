import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';

/** A rating somebody already gave: read-only, said as one phrase to a screen reader. */
export function StarsGiven({ n }: { n: number }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex gap-0.5" role="img" aria-label={t('contract.rating', { n: num(n) })}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`h-4 w-4 ${i <= n ? 'fill-rating text-rating' : 'text-muted-fg'}`} aria-hidden />)}
    </span>
  );
}
