import { useQuery } from '@tanstack/react-query';
import { PackageSearch, Search } from 'lucide-react';
import { lazy, Suspense, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CategoryArt, EmptyArt, type CategoryKind } from '@/components/art';
import { CategoryChips } from '@/components/CategoryChips';
import { DistrictSelect, InstitutionPicker, ListingCard } from '@/components/shared';
import { Button, EmptyState, Input, LinkButton, QueryState, Skeleton } from '@/components/ui';
import { num } from '@/i18n';
import { api, type Category, type CategorySection, type ListingBase, type Page } from '@/lib/api';
import { chipCategories, visibleSections } from '@/lib/homeSections';
import { useCategories, useLocalName, useViewer } from '@/lib/hooks';
import { usePageMeta } from '@/lib/meta';
import { useInView } from '@/lib/useInView';

/** The URL parameters the quick filters share with /browse. */
const FILTERS = ['new_or_used', 'institution_id', 'area_id'] as const;
const PER_SECTION = 8;

/** One row: swiped sideways on a phone (the next card peeks in), a four-column grid on wider screens. */
const ROW = '-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 py-1 md:mx-0 md:grid md:grid-cols-4 md:gap-4 md:overflow-visible md:px-0';
const CELL = 'w-[68%] max-w-64 shrink-0 snap-start sm:w-56 md:w-auto md:max-w-none [&>*]:h-full';

function Section({ title, count, to, items, eager }: { title: string; count?: number; to: string; items: ListingBase[]; eager?: boolean }) {
  const { t } = useTranslation();
  const heading = useId();
  return (
    <section aria-labelledby={heading}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={heading} className="break-words text-xl font-bold sm:text-2xl">{title}</h2>
          {count != null && <p className="text-sm text-muted-fg">{t('home.count', { count, n: num(count) })}</p>}
        </div>
        <Link className="link shrink-0 py-2 text-sm" to={to}>{t('home.seeAllShort')}<span className="sr-only">: {title}</span></Link>
      </div>
      <ul className={ROW}>
        {items.map((l, i) => <li key={l.id} className={CELL}><ListingCard l={l} eager={eager && i < 2} /></li>)}
      </ul>
    </section>
  );
}

function SectionSkeletons() {
  const { t } = useTranslation();
  return (
    <div role="status" className="space-y-10">
      <span className="sr-only">{t('common.loading')}</span>
      {[0, 1].map((s) => (
        <div key={s} className="space-y-3">
          <Skeleton className="h-7 w-40" />
          <div className={ROW}>{[0, 1, 2, 3].map((c) => <div key={c} className={CELL}><Skeleton className="aspect-[3/4]" /></div>)}</div>
        </div>
      ))}
    </div>
  );
}

function useSections(params: Record<string, string>) {
  const { viewer } = useViewer();
  return useQuery({
    queryKey: ['by-category', params, viewer],
    queryFn: async () => (await api.get<CategorySection[]>('/listings/by-category', { params: { ...params, per_category: PER_SECTION } })).data,
    placeholderData: (prev) => prev,
  });
}

/** Listings grouped by category, narrowed by the chip and the quick filters. */
function Sections({ query, params, active, onClear }: { query: ReturnType<typeof useSections>; params: Record<string, string>; active: Category | null; onClear: () => void }) {
  const { t } = useTranslation();
  const local = useLocalName();
  // listings without a category belong to no section: only then is the plain "latest" row shown
  const uncategorised = !active && query.data?.length === 0 && !query.isPlaceholderData;
  const { viewer } = useViewer();
  const latest = useQuery({
    queryKey: ['latest', params, viewer],
    enabled: uncategorised,
    queryFn: async () => (await api.get<Page<ListingBase>>('/listings', { params: { ...params, page_size: PER_SECTION } })).data,
  });
  const browse = (category?: Category) => `/browse?${new URLSearchParams({ ...(category && { category_id: category.id }), ...params })}`;
  const icon = <PackageSearch className="h-7 w-7" />;
  const filtered = Object.keys(params).length > 0;
  const nothing: ReactNode = filtered
    ? <EmptyState art={<EmptyArt kind="search" />} icon={icon} title={t('listing.noMatch')} hint={t('listing.noMatchHint')} action={<Button variant="secondary" onClick={onClear}>{t('listing.clear')}</Button>} />
    : <EmptyState art={<EmptyArt kind="box" />} icon={icon} title={t('home.emptyListings')} hint={t('home.emptyHint')} action={<LinkButton to="/app/sell">{t('home.sellCta')}</LinkButton>} />;

  return (
    <QueryState query={query} loading={<SectionSkeletons />} isEmpty={() => false}>
      {(sections) => {
        if (!sections.length && !active) {
          return (
            <QueryState query={latest} loading={<SectionSkeletons />} isEmpty={(d) => !d.items.length} empty={nothing}>
              {(d) => <Section title={t('home.latest')} to={browse()} items={d.items} eager />}
            </QueryState>
          );
        }
        const shown = visibleSections(sections, active);
        if (!shown.length && active) {
          return filtered
            ? nothing
            : <EmptyState art={<EmptyArt kind="box" />} icon={icon} title={t('home.emptyCategory', { name: local(active) })} hint={t('home.emptyHint')} action={<LinkButton to="/app/sell">{t('home.sellCta')}</LinkButton>} />;
        }
        return (
          <div className="space-y-10">
            {shown.map((s, i) => <Section key={s.category.id} title={local(s.category)} count={s.total} to={browse(s.category)} items={s.items} eager={i === 0} />)}
          </div>
        );
      }}
    </QueryState>
  );
}

/** Picture tiles: a category chip each (by slug of the reference data), and the job board. */
const TILE_SLUG: Record<string, string> = { books: 'books', medical: 'medical-books', engineering: 'engineering-books', instruments: 'instruments' };
const TILES: [CategoryKind, boolean][] = [['books', false], ['medical', false], ['engineering', false], ['instruments', false], ['jobs', true]];

const HowStory = lazy(() => import('@/features/howItWorks'));

/** A real sequence: verify, then trade, then choose a courier. The three cards are what loads first; the animated story
 *  (its own chunk) replaces them when the section is near the screen, in a box of the same height. */
function HowSection({ how }: { how: string[][] }) {
  const { t } = useTranslation();
  const { ref, seen } = useInView<HTMLElement>('400px');
  const cards = (
    <ol className="grid gap-4 md:grid-cols-3">
      {how.map(([title, text], i) => (
        <li key={title} className="flex gap-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-lg font-bold text-primary-fg" aria-hidden>{num(i + 1)}</span>
          <div><h3 className="font-semibold">{title}</h3><p className="mt-1 text-sm text-muted-fg">{text}</p></div>
        </li>
      ))}
    </ol>
  );
  return (
    <section ref={ref} aria-labelledby="how" className="min-h-[34rem] space-y-4 lg:min-h-[30rem]">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="how" className="text-2xl font-bold">{t('home.howTitle')}</h2>
        <Link to="/how-it-works" className="link inline-flex min-h-11 items-center text-sm">{t('how.seeAll')}</Link>
      </div>
      {seen ? <Suspense fallback={cards}><HowStory mode="compact" /></Suspense> : cards}
    </section>
  );
}

export function HomePage() {
  const { t } = useTranslation();
  usePageMeta({ title: t('home.heroTitle'), description: t('home.heroSub') });
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState('');
  const [inst, setInst] = useState<string | null>(null);
  const categories = useCategories().data ?? [];
  const active = categories.find((c) => c.slug === sp.get('cat')) ?? null;
  const params = Object.fromEntries(FILTERS.flatMap((k) => (sp.get(k) ? [[k, sp.get(k)!]] : [])));
  const sections = useSections(params);
  const set = (key: (typeof FILTERS)[number] | 'cat', value: string) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(key, value); else next.delete(key);
    setSp(next, { replace: true });
  };
  const clear = () => {
    const next = new URLSearchParams(sp);
    for (const k of FILTERS) next.delete(k);
    setSp(next, { replace: true });
  };
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (inst) p.set('institution_id', inst);
    nav(`/browse?${p}`);
  };
  const how = [[t('home.how1'), t('home.how1d')], [t('home.how2'), t('home.how2d')], [t('home.how3'), t('home.how3d')]];

  return (
    <div className="space-y-8 sm:space-y-12">
      <section className="space-y-3 sm:space-y-5">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold leading-tight tracking-tight sm:text-5xl">{t('home.heroTitle')}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-fg sm:mt-3 sm:text-lg">{t('home.heroSub')}</p>
        </div>
        <form onSubmit={go} role="search" className="card awning max-w-3xl">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-3 sm:grid-cols-[1fr_1fr_auto]">
            <div className="relative col-span-2 sm:col-span-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden />
              <Input type="search" className="!pl-9" aria-label={t('home.searchPlaceholder')} placeholder={t('home.searchPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <InstitutionPicker value={inst} onChange={setInst} placeholder={t('home.pickUniversity')} />
            <Button size="md">{t('common.search')}</Button>
          </div>
        </form>
      </section>

      <section aria-labelledby="tiles">
        <h2 id="tiles" className="sr-only">{t('home.tiles.title')}</h2>
        <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0">
          {TILES.map(([kind, slug]) => {
            const body = <><CategoryArt kind={kind} /><span className="text-sm font-semibold">{t(`home.tiles.${kind}`)}</span></>;
            const cls = 'card flex min-h-11 w-28 shrink-0 snap-start flex-col items-center gap-1.5 p-3 text-center hover:bg-primary-soft sm:w-auto aria-pressed:border-primary aria-pressed:bg-primary-soft';
            return (
              <li key={kind} className="contents">
                {slug ? <Link to="/jobs" className={cls}>{body}</Link>
                  : <button type="button" className={cls} aria-pressed={active?.slug === TILE_SLUG[kind]} onClick={() => set('cat', active?.slug === TILE_SLUG[kind] ? '' : TILE_SLUG[kind])}>{body}</button>}
              </li>
            );
          })}
        </ul>
      </section>

      <div>
        {/* stays under the header while the sections scroll by */}
        <div className="sticky top-[var(--header-h)] z-20 -mx-4 mb-3 border-b border-border bg-bg px-4 py-1.5">
          <CategoryChips categories={chipCategories(categories, sections.data ?? [], active)} activeId={active?.id ?? null} onSelect={(c) => set('cat', c?.slug ?? '')} />
        </div>
        <div role="group" aria-label={t('listing.filters')} className="mb-6 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          {(['new', 'used'] as const).map((v) => (
            <button key={v} type="button" className="chip min-h-11 justify-center bg-card" aria-pressed={params.new_or_used === v} onClick={() => set('new_or_used', params.new_or_used === v ? '' : v)}>{t(`listing.${v}`)}</button>
          ))}
          <div className="col-span-2 sm:w-72"><InstitutionPicker value={params.institution_id ?? null} onChange={(id) => set('institution_id', id ?? '')} placeholder={t('listing.allUniversities')} /></div>
          <DistrictSelect className="col-span-2 sm:!w-48" aria-label={t('listing.area')} value={params.area_id} onChange={(v) => set('area_id', v)} allLabel={t('listing.allAreas')} />
          {Object.keys(params).length > 0 && <button type="button" className="link col-span-2 min-h-11 text-sm sm:px-2" onClick={clear}>{t('listing.clear')}</button>}
        </div>
        <Sections query={sections} params={params} active={active} onClear={clear} />
      </div>

      <section className="card flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="max-w-xl"><h2 className="text-xl font-bold">{t('home.jobsTitle')}</h2><p className="mt-1 text-muted-fg">{t('home.jobsSub')}</p></div>
        <LinkButton to="/jobs" size="lg">{t('nav.jobs')}</LinkButton>
      </section>

      <HowSection how={how} />
    </div>
  );
}
