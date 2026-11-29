import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '@/lib/api';
import { useLocalName } from '@/lib/hooks';

/** "All" and the categories as one row of toggles; on a phone the row scrolls sideways. */
export function CategoryChips({ categories, activeId, onSelect }: { categories: Category[]; activeId: string | null; onSelect: (c: Category | null) => void }) {
  const { t } = useTranslation();
  const local = useLocalName();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { // a shared link may choose a chip that is off to the side: bring it into view, without moving the page
    const el = row.current, on = el?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [activeId, categories.length]);
  const chip = (c: Category | null) => (
    <button key={c?.id ?? 'all'} type="button" className="chip min-h-11 shrink-0 bg-card font-medium" aria-pressed={(c?.id ?? null) === activeId} onClick={() => onSelect(c)}>
      {c ? local(c) : t('common.all')}
    </button>
  );
  return (
    <div ref={row} role="group" aria-label={t('home.categories')} className="scroll-fade relative flex gap-2 overflow-x-auto py-1 pl-0.5 pr-8">
      {chip(null)}
      {categories.map(chip)}
    </div>
  );
}
