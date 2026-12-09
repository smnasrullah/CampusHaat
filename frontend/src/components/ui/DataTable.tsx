import { clsx } from 'clsx';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsWide } from '@/lib/useIsWide';
import { Pagination } from './Pagination';

export interface Column<T> {
  header: string; cell: (row: T) => ReactNode; numeric?: boolean; nowrap?: boolean; className?: string;
  /** What to sort by: makes the column header a sort button. */
  sort?: (row: T) => string | number;
}
export interface SortState { col: string; dir: 'asc' | 'desc' }

interface Props<T> {
  label: string;
  rows: T[];
  rowKey: (row: T) => string;
  columns: Column<T>[];
  /** Buttons for one row. On phones they sit under the card, always visible. */
  actions?: (row: T) => ReactNode;
  actionsLabel: string;
  /** Enter on a focused row. */
  onOpen?: (row: T) => void;
  rowClass?: (row: T) => string | undefined;
  /** Sorting by a column's `sort`. Pass both to control it (saved views); pass neither and the table remembers it itself. */
  sort?: SortState | null;
  onSort?: (s: SortState | null) => void;
  /** Rows per page; leave out to show all of them. */
  pageSize?: number;
  /** Keep the header in view while a long table scrolls. */
  sticky?: boolean;
  /** rowKey of the row a link pointed at (?item=): marked aria-current, its page shown, scrolled into view once. */
  highlight?: string | null;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const compare = (a: string | number, b: string | number) => (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b)));

/**
 * A dense table on wide screens, one card per row on phones (nothing is ever pushed off to the side).
 * Keyboard: Tab reaches the table once; j / k or the arrows move between rows; Enter opens the row.
 * Optional: sortable columns (aria-sort), pages, a sticky header.
 */
export function DataTable<T>({ label, rows, rowKey, columns, actions, actionsLabel, onOpen, rowClass, sort: sortProp, onSort, pageSize, sticky, highlight }: Props<T>) {
  const { t } = useTranslation();
  const wide = useIsWide();
  const [active, setActive] = useState(0);
  const [own, setOwn] = useState<SortState | null>(null);
  const [page, setPage] = useState(1);
  const sort = onSort ? sortProp ?? null : own;
  const setSort = onSort ?? setOwn;

  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.header === sort.col && c.sort);
    if (!sort || !col?.sort) return rows;
    const by = col.sort;
    return [...rows].sort((a, b) => (sort.dir === 'asc' ? 1 : -1) * compare(by(a), by(b)));
  }, [rows, sort, columns]);
  const pages = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const shown = pageSize ? sorted.slice((Math.min(page, pages) - 1) * pageSize, Math.min(page, pages) * pageSize) : sorted;
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  // the row a link pointed at: show its page and bring it into view, once per target
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    if (!highlight || shownFor.current === highlight) return;
    const at = sorted.findIndex((r) => rowKey(r) === highlight);
    if (at < 0) return;
    shownFor.current = highlight;
    if (pageSize) setPage(Math.floor(at / pageSize) + 1);
    requestAnimationFrame(() => document.querySelector('[aria-current="true"][data-highlight]')?.scrollIntoView?.({ block: 'center' }));
  }, [highlight, sorted, rowKey, pageSize]);
  const mark = (row: T) => (highlight && rowKey(row) === highlight ? { 'aria-current': true as const, 'data-highlight': '' } : {});
  const markClass = (row: T) => (highlight && rowKey(row) === highlight ? 'ring-2 ring-primary' : undefined);
  useEffect(() => { if (active >= shown.length) setActive(Math.max(0, shown.length - 1)); }, [shown.length, active]);

  const next = (header: string) => setSort(sort?.col !== header ? { col: header, dir: 'asc' } : sort.dir === 'asc' ? { col: header, dir: 'desc' } : null);
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, i: number) => {
    if (e.target !== e.currentTarget) return; // keys typed on a button inside the row are the button's
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
    if (step) {
      e.preventDefault();
      const nextRow = e.currentTarget.parentElement?.children[i + step] as HTMLElement | undefined;
      nextRow?.focus();
    } else if (e.key === 'Enter' && onOpen) {
      e.preventDefault();
      onOpen(shown[i]);
    }
  };
  const pager = pageSize && pages > 1 ? <div className="pt-3"><Pagination page={Math.min(page, pages)} pages={pages} onPage={setPage} /></div> : null;
  const sortable = columns.filter((c) => c.sort);

  if (!wide) {
    return (
      <div>
        {sortable.length > 0 && (
          <div className="mb-3 flex items-center gap-2 text-sm">
            <label htmlFor="dt-sort" className="text-muted-fg">{t('ui.sortBy')}</label>
            <select id="dt-sort" className="input !w-auto" value={sort?.col ?? ''} onChange={(e) => setSort(e.target.value ? { col: e.target.value, dir: sort?.dir ?? 'asc' } : null)}>
              <option value="">—</option>
              {sortable.map((c) => <option key={c.header} value={c.header}>{c.header}</option>)}
            </select>
            {sort && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}>{t(sort.dir === 'asc' ? 'ui.ascending' : 'ui.descending')}</button>}
          </div>
        )}
        <ul aria-label={label} className="space-y-3">
          {shown.map((row) => (
            <li key={rowKey(row)} {...mark(row)} className={clsx('card space-y-2 p-4', rowClass?.(row), markClass(row))}>
              <dl className="space-y-1.5 text-sm">
                {columns.map((c, i) => (
                  <div key={c.header} className={i === 0 ? '' : 'grid grid-cols-[7rem_minmax(0,1fr)] gap-2'}>
                    <dt className={i === 0 ? 'sr-only' : 'text-muted-fg'}>{c.header}</dt>
                    <dd className={clsx('min-w-0 break-words', i === 0 && 'text-base font-semibold', c.numeric && 'tabular-nums')}>{c.cell(row)}</dd>
                  </div>
                ))}
              </dl>
              {actions && <div className="flex flex-wrap gap-2 pt-1 empty:hidden">{actions(row)}</div>}
            </li>
          ))}
        </ul>
        {pager}
      </div>
    );
  }
  const head = clsx(sticky && 'sticky top-0 z-10');
  return (
    <div>
      {/* focusable so that keyboard users can scroll a table wider than the window */}
      <div className={clsx('card overflow-x-auto', sticky && 'max-h-[70vh] overflow-y-auto')} role="region" aria-label={label} tabIndex={0}>
        <table className="table">
          <caption className="sr-only">{label}</caption>
          <thead className="bg-muted/60">
            <tr>
              {columns.map((c) => {
                const on = sort?.col === c.header ? sort.dir : null;
                return (
                  <th key={c.header} scope="col" aria-sort={c.sort ? (on === 'asc' ? 'ascending' : on === 'desc' ? 'descending' : 'none') : undefined} className={clsx(head, 'bg-muted', c.numeric && '!text-right')}>
                    {c.sort ? (
                      <button type="button" onClick={() => next(c.header)} className={clsx('inline-flex min-h-8 items-center gap-1 rounded font-semibold hover:text-primary', c.numeric && 'flex-row-reverse')}>
                        {c.header}
                        {on === 'asc' ? <ArrowUp className="h-3.5 w-3.5" aria-hidden /> : on === 'desc' ? <ArrowDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden />}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
              {actions && <th scope="col" className={clsx(head, 'sticky right-0 bg-muted !text-right')}>{actionsLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, i) => (
              <tr key={rowKey(row)} data-row tabIndex={i === active ? 0 : -1} onFocus={(e) => { if (e.target === e.currentTarget) setActive(i); }} onKeyDown={(e) => onKey(e, i)} {...mark(row)} className={clsx(rowClass?.(row), markClass(row))}>
                {columns.map((c) => <td key={c.header} className={clsx(c.numeric && 'text-right tabular-nums', c.nowrap && 'whitespace-nowrap', c.className)}>{c.cell(row)}</td>)}
                {/* pinned to the right edge: the buttons are visible however wide the table gets */}
                {actions && <td className="sticky right-0 bg-card"><div className="flex justify-end gap-2">{actions(row)}</div></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pager}
    </div>
  );
}
