import { clsx } from 'clsx';
import { ChevronRight, LayoutGrid, Menu } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorState, Loading, Popover } from '@/components/ui';
import type { Category } from '@/lib/api';
import { useCategories, useLocalName } from '@/lib/hooks';

/** Parents (no parent_id) with their children, from the real category list. */
export function categoryTree(all: Category[]) {
  return all.filter((c) => !c.parent_id).map((parent) => ({ parent, children: all.filter((c) => c.parent_id === parent.id) }));
}
export const browseCategory = (c: Category) => `/browse?category_id=${c.id}`;

/**
 * "All categories": parents on the left, the hovered or focused parent's children on the right.
 * Keyboard: ↓ on the button opens it; ↑ ↓ move through parents; → goes into the children (↑ ↓ there, ← back); Esc closes.
 */
export function MegaMenu() {
  const { t } = useTranslation();
  const local = useLocalName();
  // read every field here: TanStack Query re-renders only for fields read during render, and the panel below is
  // rendered later (inside the popover / sheet), so its reads alone would not count
  const { data, isError, error, isFetching, refetch } = useCategories();
  const tree = categoryTree(data ?? []);
  const [current, setCurrent] = useState(0);
  const left = useRef<(HTMLButtonElement | null)[]>([]);
  const right = useRef<(HTMLAnchorElement | null)[]>([]);
  const shown = tree[Math.min(current, tree.length - 1)];

  const onLeft = (e: KeyboardEvent, i: number) => {
    const to = { ArrowDown: (i + 1) % tree.length, ArrowUp: (i - 1 + tree.length) % tree.length, Home: 0, End: tree.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); setCurrent(to); left.current[to]?.focus(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setCurrent(i); setTimeout(() => right.current[0]?.focus()); }
  };
  const onRight = (e: KeyboardEvent, i: number) => {
    const n = right.current.filter(Boolean).length;
    const to = { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n }[e.key];
    if (to !== undefined) { e.preventDefault(); right.current[to]?.focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); left.current[current]?.focus(); }
  };

  return (
    <Popover
      label={t('megaMenu.title')}
      placement="bottom-start"
      className="anim-pop z-[70] w-[min(44rem,calc(100vw-2rem))] rounded-ui-md border border-border bg-card p-2 text-fg shadow-e3"
      trigger={
        <button type="button" onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.click(); } }}
          className="flex min-h-11 items-center gap-2 rounded-ui-sm px-3 text-sm font-semibold hover:bg-muted">
          <Menu className="h-4 w-4" aria-hidden />{t('megaMenu.button')}
        </button>
      }
    >
      {(close) => {
        if (data === undefined) return isError ? <ErrorState compact error={error} onRetry={() => void refetch()} retrying={isFetching} /> : <Loading rows={4} className="h-9" />;
        if (!tree.length) return <EmptyState icon={<LayoutGrid className="h-6 w-6" />} title={t('megaMenu.empty')} />;
        right.current = [];
        return (
          <div className="grid grid-cols-[minmax(0,15rem)_minmax(0,1fr)] gap-2">
            <ul role="menu" aria-label={t('megaMenu.title')} className="space-y-0.5 border-r border-border pr-2">
              {tree.map(({ parent }, i) => (
                <li key={parent.id} role="none">
                  <button
                    ref={(el) => { left.current[i] = el; }} type="button" role="menuitem" aria-haspopup="true" aria-expanded={i === current}
                    onMouseEnter={() => setCurrent(i)} onFocus={() => setCurrent(i)} onKeyDown={(e) => onLeft(e, i)}
                    className={clsx('flex min-h-11 w-full items-center justify-between gap-2 rounded-ui-sm px-3 text-left text-sm font-medium', i === current ? 'bg-primary-soft text-primary' : 'hover:bg-muted')}
                  >
                    {local(parent)}<ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {shown && (
              <ul role="menu" aria-label={local(shown.parent)} className="grid content-start gap-0.5 sm:grid-cols-2">
                {[...shown.children, shown.parent].map((c, i) => (
                  <li key={c.id} role="none">
                    <Link
                      ref={(el) => { right.current[i] = el; }} role="menuitem" to={browseCategory(c)} onClick={close} onKeyDown={(e) => onRight(e, i)}
                      className={clsx('flex min-h-11 items-center rounded-ui-sm px-3 text-sm hover:bg-muted focus-visible:bg-muted', c === shown.parent && 'font-semibold text-primary')}
                    >
                      {c === shown.parent ? t('megaMenu.allIn', { name: local(c) }) : local(c)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }}
    </Popover>
  );
}
