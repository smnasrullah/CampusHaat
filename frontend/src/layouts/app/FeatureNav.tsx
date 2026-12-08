/**
 * "All features": every page of the account type in its groups, with icons, live counts and the page on screen
 * highlighted. A filter box narrows it as you type; groups fold and stay folded (per account type); ↑ ↓ Home End move
 * between entries. The desktop sidebar and the phone's "More" sheet both draw this, from the same config.
 */
import { clsx } from 'clsx';
import { ChevronDown, Search, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { CountBadge } from '@/components/CountBadge';
import { usePublicConfig } from '@/lib/publicConfig';
import type { AccountType } from '@/store/auth';
import { allItems, type NavConfig, type NavItem } from './navConfig';

const FOLDED = (type: AccountType) => `ch-nav-folded-${type}`;
function readFolded(type: AccountType): string[] {
  try { const v = JSON.parse(localStorage.getItem(FOLDED(type)) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}

/** Letters only, case and Bangla vowel signs kept: "পেমেন্ট" finds "পেমেন্ট যাচাই". */
const norm = (s: string) => s.toLocaleLowerCase().normalize('NFC').trim();

export function FeatureNav({ type, config, counts, collapsed = false, label, onPick, onReport, autoFocusFilter = false }: {
  type: AccountType;
  config: NavConfig;
  counts: Record<string, number>;
  /** icons only (the desktop sidebar folded to a rail) */
  collapsed?: boolean;
  label: string;
  /** after following a link (the phone sheet closes) */
  onPick?: () => void;
  /** "Report to admin" was chosen */
  onReport?: () => void;
  autoFocusFilter?: boolean;
}) {
  const { t } = useTranslation();
  const filterId = useId();
  const [q, setQ] = useState('');
  const [folded, setFolded] = useState<string[]>(() => readFolded(type));
  const list = useRef<HTMLDivElement>(null);
  const big = type === 'delivery';
  const form = usePublicConfig().data?.feedback_form_url;

  const fold = (id: string) => setFolded((f) => {
    const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
    try { localStorage.setItem(FOLDED(type), JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });

  const groups = useMemo(() => {
    const needle = norm(q);
    return config.groups
      .map((g) => ({ ...g, items: g.items.filter((i) => (i.kind !== 'feedback' || form) && (!needle || norm(t(i.label)).includes(needle) || (g.title && norm(t(g.title)).includes(needle)))) }))
      .filter((g) => g.items.length > 0);
  }, [config, q, t, form]);

  /** ↑ ↓ Home End between the entries (links and group headings), as in a menu; Tab still leaves the list. */
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>('a[href], button') ?? [])];
    if (!all.length) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : e.key === 'ArrowDown' ? (at + 1) % all.length : at <= 0 ? all.length - 1 : at - 1;
    e.preventDefault();
    all[to].focus();
  };

  const rowClass = (active: boolean) => clsx('relative flex w-full items-center gap-3 rounded-ui-md px-3 text-left text-sm font-medium outline-offset-[-2px]',
    big ? 'min-h-12' : type === 'admin' ? 'min-h-10' : 'min-h-11', collapsed && 'justify-center px-0',
    active ? 'bg-primary text-primary-fg' : 'hover:bg-muted');
  const inside = (i: NavItem) => (
    <>
      <i.icon className={clsx('shrink-0', big ? 'h-5 w-5' : 'h-[18px] w-[18px]')} aria-hidden />
      <span className={clsx('min-w-0 flex-1 truncate', collapsed && 'sr-only')}>{t(i.label)}</span>
      <CountBadge n={i.badge ? counts[i.badge] ?? 0 : 0} size={collapsed ? 'sm' : 'md'} className={collapsed ? 'absolute -right-0.5 -top-0.5' : undefined} />
    </>
  );
  const row = (i: NavItem) => {
    const title = collapsed ? t(i.label) : undefined;
    return (
      <li key={i.to}>
        {i.kind === 'report' ? <button type="button" title={title} className={rowClass(false)} onClick={() => { onPick?.(); onReport?.(); }}>{inside(i)}</button>
          : i.kind === 'feedback' ? <a href={form ?? undefined} target="_blank" rel="noopener noreferrer" title={title} className={rowClass(false)} onClick={onPick}>{inside(i)}</a>
            : <NavLink to={i.to} end={i.end ?? allItems(config).some((o) => o.to.startsWith(`${i.to}/`))} onClick={onPick} title={title} className={({ isActive }) => rowClass(isActive)}>{inside(i)}</NavLink>}
      </li>
    );
  };

  return (
    <nav aria-label={label} onKeyDown={onKey} className="flex min-h-0 flex-col">
      {!collapsed && (
        <div className="relative mb-2">
          <label htmlFor={filterId} className="sr-only">{t('nav.filter')}</label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden />
          <input id={filterId} type="search" value={q} autoFocus={autoFocusFilter} autoComplete="off" placeholder={t('nav.filter')}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); }
              if (e.key === 'Enter') { const first = list.current?.querySelector<HTMLAnchorElement>('a[href]'); if (first && q) { e.preventDefault(); first.click(); } }
            }}
            className="h-10 w-full rounded-ui-md border border-field-border bg-card pl-9 pr-9 text-sm placeholder:text-muted-fg" />
          {q && <button type="button" onClick={() => setQ('')} className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-ui-sm text-muted-fg hover:text-fg"><X className="h-4 w-4" aria-hidden /><span className="sr-only">{t('nav.filterClear')}</span></button>}
        </div>
      )}
      <div ref={list} className="min-h-0 flex-1">
        {groups.length === 0 && <p role="status" className="px-3 py-4 text-sm text-muted-fg">{t('nav.filterNone')}</p>}
        {groups.map((g, gi) => {
          const open = !!q || collapsed || !g.title || !folded.includes(g.id);
          const waiting = g.items.reduce((s, i) => s + (i.badge ? Math.max(0, counts[i.badge] ?? 0) : 0), 0);
          const listId = `${filterId}-${g.id}`;
          return (
            <div key={g.id} className={gi ? 'mt-2' : ''}>
              {g.title && !collapsed && (
                <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => fold(g.id)} disabled={!!q}
                  className="flex min-h-9 w-full items-center gap-2 rounded-ui-sm px-3 text-xs font-semibold text-muted-fg hover:text-fg disabled:cursor-default">
                  <span className="flex-1 text-left">{t(g.title)}</span>
                  {!open && <CountBadge n={waiting} size="sm" />}
                  <ChevronDown className={clsx('h-4 w-4 transition-transform duration-quick', !open && '-rotate-90')} aria-hidden />
                </button>
              )}
              {g.title && collapsed && <hr className="my-2 border-border" />}
              {open && <ul id={listId} className="space-y-0.5">{g.items.map(row)}</ul>}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
