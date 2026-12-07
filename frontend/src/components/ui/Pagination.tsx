import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';

/** Up to seven slots: first, last, the current page with its neighbours, and gaps (null) between. */
export function pageSlots(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, null, pages];
  if (page >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages];
  return [1, null, page - 1, page, page + 1, null, pages];
}

export function Pagination({ page, pages, onPage }: { page: number; pages: number; onPage: (n: number) => void }) {
  const { t } = useTranslation();
  if (pages <= 1) return null;
  const cell = 'grid h-11 min-w-11 place-items-center rounded-ui-sm px-2 text-sm font-semibold tabular-nums transition-colors duration-instant';
  return (
    <nav aria-label={t('ui.pages')} className="flex flex-wrap items-center justify-center gap-1">
      <button type="button" className={clsx(cell, 'hover:bg-muted disabled:opacity-40')} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('ui.prev')}><ChevronLeft className="h-4 w-4" aria-hidden /></button>
      {pageSlots(page, pages).map((n, i) => n === null
        ? <span key={`gap-${i}`} className="px-1 text-muted-fg" aria-hidden>…</span>
        : (
          <button key={n} type="button" data-page={n} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined} aria-label={t('ui.page', { n: num(n) })}
            className={clsx(cell, n === page ? 'bg-primary text-primary-fg' : 'hover:bg-muted')}>
            {num(n)}
          </button>
        ))}
      <button type="button" className={clsx(cell, 'hover:bg-muted disabled:opacity-40')} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('ui.next')}><ChevronRight className="h-4 w-4" aria-hidden /></button>
    </nav>
  );
}
