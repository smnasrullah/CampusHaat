import { clsx } from 'clsx';
import { BookOpen, GraduationCap, Hash, LayoutGrid, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { InstitutionPicker } from '@/components/shared';
import { Skeleton } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useCategories, useLocalName, useSuggestions } from '@/lib/hooks';

interface Option { id: string; label: string; hint?: string; href: string; icon: ReactNode }

/**
 * The one search: category and university scopes, a box with suggestions (WAI-ARIA combobox: ↑ ↓ Enter Esc,
 * aria-activedescendant), and Enter that always searches Browse, even when suggestions failed or are still loading.
 * `header`: the category scope beside the box, and the university scope with `withUniversity`; `mobile`: the box alone.
 */
export function SearchBar({ variant, withUniversity, className }: { variant: 'header' | 'mobile'; withUniversity?: boolean; className?: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const local = useLocalName();
  const base = useId();
  const box = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [university, setUniversity] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const categories = useCategories().data ?? [];
  const s = useSuggestions(q);

  const groups = useMemo(() => {
    const icon = (I: typeof Search) => <I className="h-4 w-4 shrink-0 text-muted-fg" aria-hidden />;
    const g: { title: string; options: Option[] }[] = [
      { title: t('search.listings'), options: s.listings.map((l) => ({ id: `l-${l.id}`, label: l.title, hint: l.author ?? undefined, href: `/listing/${l.id}`, icon: icon(BookOpen) })) },
      { title: t('search.courseCodes'), options: s.courseCodes.map((c) => ({ id: `c-${c}`, label: t('search.courseCode', { code: c }), href: `/browse?${new URLSearchParams({ q: c })}`, icon: icon(Hash) })) },
      { title: t('search.categories'), options: s.categories.map((c) => ({ id: `k-${c.id}`, label: local(c), href: `/browse?category_id=${c.id}`, icon: icon(LayoutGrid) })) },
      { title: t('search.universities'), options: s.institutions.map((i) => ({ id: `u-${i.id}`, label: local(i), hint: i.short_name ?? undefined, href: `/browse?institution_id=${i.id}`, icon: icon(GraduationCap) })) },
    ];
    return g.filter((x) => x.options.length);
  }, [s.listings, s.courseCodes, s.categories, s.institutions, t, local]);
  const flat = groups.flatMap((g) => g.options);
  const showPanel = open && s.active;
  useEffect(() => setActive(-1), [q]);

  const go = (href: string) => { setOpen(false); setActive(-1); box.current?.blur(); nav(href); };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (category) p.set('category_id', category);
    if (university) p.set('institution_id', university);
    go(`/browse?${p}`);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!flat.length) return;
      e.preventDefault();
      setOpen(true);
      setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % flat.length : (a <= 0 ? flat.length : a) - 1));
    } else if (e.key === 'Enter' && showPanel && active >= 0 && flat[active]) {
      e.preventDefault();
      go(flat[active].href);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  };
  const listId = `${base}-list`;
  const optionId = (o: Option) => `${base}-${o.id}`;
  const parents = categories.filter((c) => !c.parent_id);

  return (
    <form role="search" onSubmit={submit} className={clsx('relative', className)}>
      <div className="flex h-11 items-stretch overflow-visible rounded-full bg-surface-2 shadow-[inset_0_0_0_1.5px_hsl(var(--border))] focus-within:shadow-[inset_0_0_0_2px_hsl(var(--primary))]">
        {variant === 'header' && (
          <select
            aria-label={t('search.category')} value={category} onChange={(e) => setCategory(e.target.value)}
            className="max-w-40 shrink-0 cursor-pointer truncate rounded-l-full border-r border-border bg-transparent pl-4 pr-2 text-sm font-semibold outline-none"
          >
            <option value="">{t('search.allCategories')}</option>
            {parents.map((p) => [
              <option key={p.id} value={p.id}>{local(p)}</option>,
              ...categories.filter((c) => c.parent_id === p.id).map((c) => <option key={c.id} value={c.id}>{` ${local(c)}`}</option>),
            ])}
          </select>
        )}
        {variant === 'header' && withUniversity && (
          <div className="w-56 shrink-0 border-r border-border [&_.input]:h-11 [&_.input]:rounded-none [&_.input]:border-0 [&_.input]:bg-transparent">
            <InstitutionPicker value={university} onChange={setUniversity} placeholder={t('search.anyUniversity')} aria-label={t('search.anyUniversity')} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-4">
          <Search className="h-4 w-4 shrink-0 text-muted-fg" aria-hidden />
          <input
            ref={box} type="search" role="combobox" aria-label={t('search.label')} placeholder={t('search.placeholder')} autoComplete="off" enterKeyHint="search"
            aria-expanded={showPanel} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={showPanel && active >= 0 && flat[active] ? optionId(flat[active]) : undefined}
            value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
            onBlur={(e) => { if (!e.currentTarget.form?.contains(e.relatedTarget as Node)) setOpen(false); }}
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-fg sm:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
        </div>
        <button type="submit" aria-label={t('search.submit')} className="grid w-12 shrink-0 place-items-center rounded-r-full bg-primary text-primary-fg transition-[filter] duration-instant hover:brightness-110">
          <Search className="h-5 w-5" aria-hidden />
        </button>
      </div>

      {showPanel && (
        <div className="anim-pop absolute inset-x-0 top-full z-50 mt-2 max-h-[min(70vh,28rem)] overflow-y-auto rounded-ui-md border border-border bg-card p-2 shadow-e3">
          {s.isError && <p role="alert" className="px-3 py-2 text-sm text-danger">{errorMessage(s.error, t)}</p>}
          {!flat.length && s.isFetching && (
            <div role="status" className="space-y-2 p-2"><span className="sr-only">{t('search.searching')}</span><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-1/2" /></div>
          )}
          {!flat.length && !s.isFetching && !s.isError && <p className="px-3 py-2 text-sm text-muted-fg">{t('search.nothing')}</p>}
          <ul id={listId} role="listbox" aria-label={t('search.label')}>
            {groups.map((g) => (
              <li key={g.title} role="presentation">
                <p className="px-3 pb-1 pt-2 text-xs font-semibold text-muted-fg" role="presentation">{g.title}</p>
                <ul role="group" aria-label={g.title}>
                  {g.options.map((o) => {
                    const i = flat.indexOf(o);
                    return (
                      <li
                        key={o.id} id={optionId(o)} role="option" aria-selected={i === active}
                        onMouseDown={(e) => e.preventDefault()} onClick={() => go(o.href)} onMouseEnter={() => setActive(i)}
                        className={clsx('flex min-h-11 cursor-pointer items-center gap-3 rounded-ui-sm px-3 text-sm', i === active && 'bg-primary-soft')}
                      >
                        {o.icon}
                        <span className="min-w-0 flex-1 truncate">{o.label}</span>
                        {o.hint && <span className="shrink-0 truncate text-xs text-muted-fg">{o.hint}</span>}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
