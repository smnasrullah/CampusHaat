import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useIsWide } from '@/lib/useIsWide';


export interface Column<T> { header: string; cell: (row: T) => ReactNode; numeric?: boolean; nowrap?: boolean; className?: string }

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
}

/**
 * A dense table on wide screens, one card per row on phones (nothing is ever pushed off to the side).
 * Keyboard: Tab reaches the table once; j / k or the arrows move between rows; Enter opens the row.
 */
export function DataTable<T>({ label, rows, rowKey, columns, actions, actionsLabel, onOpen, rowClass }: Props<T>) {
  const wide = useIsWide();
  const [active, setActive] = useState(0);
  useEffect(() => { if (active >= rows.length) setActive(Math.max(0, rows.length - 1)); }, [rows.length, active]);

  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, i: number) => {
    if (e.target !== e.currentTarget) return; // keys typed on a button inside the row are the button's
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
    if (step) {
      e.preventDefault();
      const next = e.currentTarget.parentElement?.children[i + step] as HTMLElement | undefined;
      next?.focus();
    } else if (e.key === 'Enter' && onOpen) {
      e.preventDefault();
      onOpen(rows[i]);
    }
  };

  if (!wide) {
    return (
      <ul aria-label={label} className="space-y-3">
        {rows.map((row) => (
          <li key={rowKey(row)} className={clsx('card space-y-2 p-4', rowClass?.(row))}>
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
    );
  }
  return (
    // focusable so that keyboard users can scroll a table wider than the window
    <div className="card overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      <table className="table">
        <caption className="sr-only">{label}</caption>
        <thead className="bg-muted/60">
          <tr>
            {columns.map((c) => <th key={c.header} scope="col" className={c.numeric ? '!text-right' : undefined}>{c.header}</th>)}
            {actions && <th scope="col" className="sticky right-0 bg-muted !text-right">{actionsLabel}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row)} data-row tabIndex={i === active ? 0 : -1} onFocus={(e) => { if (e.target === e.currentTarget) setActive(i); }} onKeyDown={(e) => onKey(e, i)} className={rowClass?.(row)}>
              {columns.map((c) => <td key={c.header} className={clsx(c.numeric && 'text-right tabular-nums', c.nowrap && 'whitespace-nowrap', c.className)}>{c.cell(row)}</td>)}
              {/* pinned to the right edge: the buttons are visible however wide the table gets */}
              {actions && <td className="sticky right-0 bg-card"><div className="flex justify-end gap-2">{actions(row)}</div></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
