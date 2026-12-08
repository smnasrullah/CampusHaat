/**
 * Everything this account has posted for sale: what each item is doing (views, orders, saves) and what can be done
 * with it. Students at /app/listings, shops at /shop/listings. Filters live in the address, so back and reload keep them.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Copy, ExternalLink, LayoutGrid, Link2, MoreVertical, PackageCheck, Pause, Pencil, Play, PlusCircle, Rows3, Search, ShoppingBag, Store, Trash2, TriangleAlert, Undo2, Wallet, Wrench } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { KpiCard } from '@/components/dash/KpiCard';
import { SavedViews } from '@/components/dash/SavedViews';
import { Alert, Badge, Button, EmptyState, Input, LinkButton, Loading, PageHeader, Pagination, Popover, QueryState, Select, type Tone } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage, type MyListing, type MyListings } from '@/lib/api';
import { useCategories } from '@/lib/hooks';
import { toast } from '@/lib/toast';

const STATUSES = ['', 'active', 'paused', 'sold', 'removed', 'deleted'] as const;
const SORTS = ['newest', 'oldest', 'updated', 'price_asc', 'price_desc', 'views'] as const;
const TONE: Record<string, Tone> = { active: 'success', paused: 'warn', sold: 'primary', removed: 'danger', archived: 'muted' };
const VIEW_KEY = 'ch-my-listings-view';
const readView = (fallback: 'grid' | 'table'): 'grid' | 'table' => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'table' || v === 'grid' ? v : fallback; } catch { return fallback; } };

/** What the shop console adds (pages/shop/Listings.tsx): stock edited in place, a link in each menu, header buttons. */
export interface ShopExtras { stock: (l: MyListing) => ReactNode; menu: (l: MyListing, className: string) => ReactNode; header: ReactNode }

type Action = 'pause' | 'resume' | 'mark_sold' | 'delete' | 'restore' | 'duplicate';
type Ask = { action: 'mark_sold' | 'delete'; ids: string[] };
const PATH: Record<Exclude<Action, 'delete'>, string> = { pause: 'pause', resume: 'resume', mark_sold: 'mark-sold', restore: 'restore', duplicate: 'duplicate' };

/** One listing or many: what to send, what to say, and the way back. */
function useListingActions(done: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const refresh = () => { for (const key of ['my-listings', 'listing', 'latest', 'by-category', 'browse', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] }); };
  const send = async (action: Action, id: string) => (action === 'delete' ? api.delete(`/listings/${id}`) : api.post(`/listings/${id}/${PATH[action]}`));
  const undo = (action: Action, id: string) => async () => {
    try { await send(action, id); refresh(); } catch (e) { toast.error(errorMessage(e, t)); }
  };
  const one = useMutation({
    mutationFn: async ({ action, id }: { action: Action; id: string }) => send(action, id),
    onSuccess: (_, { action, id }) => {
      refresh();
      done();
      if (action === 'delete') toast.ask(t('mine.done.delete'), t('mine.undo'), () => void undo('restore', id)());
      else if (action === 'pause') toast.ask(t('mine.done.pause'), t('mine.undo'), () => void undo('resume', id)());
      else toast.success(t(`mine.done.${action}`));
    },
    onError: (e) => { done(); toast.error(errorMessage(e, t)); },
  });
  const many = useMutation({
    mutationFn: async ({ action, ids }: { action: Action; ids: string[] }) =>
      (await api.post<{ results: { id: string; ok: boolean; code: string | null }[] }>('/listings/bulk', { ids, action })).data,
    onSuccess: (r) => {
      refresh();
      done();
      const refused = r.results.filter((x) => !x.ok);
      if (refused.length) toast.error(t('mine.bulkPartly', { done: num(r.results.length - refused.length), failed: num(refused.length), why: t(`errors.${refused[0].code}`) }));
      else toast.success(t('mine.bulkDone', { n: num(r.results.length) }));
    },
    onError: (e) => { done(); toast.error(errorMessage(e, t)); },
  });
  return { one, many };
}

function Thumb({ l }: { l: MyListing }) {
  const Icon = l.kind === 'book' ? BookOpen : Wrench;
  return l.images[0]
    ? <img src={l.images[0].thumb_url} alt="" width={80} height={80} loading="lazy" className="h-20 w-20 shrink-0 rounded-ui-sm object-cover" />
    : <span className="grid h-20 w-20 shrink-0 place-items-center rounded-ui-sm bg-muted"><Icon className="h-7 w-7 text-muted-fg" aria-hidden /></span>;
}

function Status({ l }: { l: MyListing }) {
  const { t } = useTranslation();
  return <Badge tone={TONE[l.status] ?? 'muted'}>{t(`mine.status.${l.status}`)}</Badge>;
}

function Actions({ l, base, busy, run, ask, extra }: { l: MyListing; base: string; busy: boolean; run: (a: Action) => void; ask: (a: Ask['action']) => void; extra?: ShopExtras['menu'] }) {
  const { t } = useTranslation();
  if (l.status === 'archived') return <Button size="sm" variant="secondary" loading={busy} onClick={() => run('restore')}><Undo2 className="h-4 w-4" aria-hidden />{t('mine.restore')}</Button>;
  if (l.status === 'removed') return null; // only an admin can bring it back
  const item = 'flex min-h-11 w-full items-center gap-3 rounded-ui-sm px-3 text-left text-sm font-medium hover:bg-muted';
  const share = async () => {
    try { await navigator.clipboard.writeText(`${location.origin}/listing/${l.id}`); toast.success(t('mine.linkCopied')); } catch { toast.error(t('mine.linkFailed')); }
  };
  return (
    <>
      <LinkButton to={`${base}/listings/${l.id}/edit`} size="sm" variant="secondary"><Pencil className="h-4 w-4" aria-hidden />{t('mine.edit')}</LinkButton>
      {l.status === 'active' && <Button size="sm" variant="secondary" loading={busy} onClick={() => run('pause')}><Pause className="h-4 w-4" aria-hidden />{t('mine.pause')}</Button>}
      {(l.status === 'paused' || (l.status === 'sold' && l.quantity > 0)) && <Button size="sm" loading={busy} onClick={() => run('resume')}><Play className="h-4 w-4" aria-hidden />{t('mine.resume')}</Button>}
      <Popover label={t('mine.more', { title: l.title })} trigger={<button type="button" className="icon-btn" aria-label={t('mine.more', { title: l.title })}><MoreVertical className="h-5 w-5" aria-hidden /></button>}>
        {(close) => (
          <div onClick={close}>
            {extra?.(l, item)}
            {l.status !== 'sold' && <button type="button" className={item} onClick={() => ask('mark_sold')}><PackageCheck className="h-4 w-4" aria-hidden />{t('mine.markSold')}</button>}
            <button type="button" className={item} onClick={() => run('duplicate')}><Copy className="h-4 w-4" aria-hidden />{t('mine.duplicate')}</button>
            {l.status !== 'paused' && <button type="button" className={item} onClick={() => void share()}><Link2 className="h-4 w-4" aria-hidden />{t('mine.share')}</button>}
            <Link to={`/listing/${l.id}`} className={item}><ExternalLink className="h-4 w-4" aria-hidden />{t(l.status === 'paused' ? 'mine.preview' : 'mine.view')}</Link>
            <button type="button" className={`${item} text-danger`} onClick={() => ask('delete')}><Trash2 className="h-4 w-4" aria-hidden />{t('mine.delete')}</button>
          </div>
        )}
      </Popover>
    </>
  );
}

/** Said when the list is narrowed to one category (the shop's Categories page links here). */
function CategoryNote({ id, onClear }: { id: string; onClear: () => void }) {
  const { t, i18n } = useTranslation();
  const found = useCategories().data?.find((c) => c.id === id);
  return (
    <Alert tone="primary" action={<Button size="sm" variant="secondary" onClick={onClear}>{t('mine.showAll')}</Button>}>
      {t('mine.inCategory', { name: (i18n.language === 'bn' ? found?.name_bn : found?.name_en) ?? '…' })}
    </Alert>
  );
}

export function MyListingsPage({ base = '/app', shop }: { base?: '/app' | '/shop'; shop?: ShopExtras }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const sort = params.get('sort') ?? 'newest';
  const attention = params.get('attention') === '1';
  const item = params.get('item');
  const category = params.get('category');
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [sent, setSent] = useState(q);
  const [view, setView] = useState(() => readView(shop ? 'table' : 'grid'));
  const [selected, setSelected] = useState<string[]>([]);
  const [asking, setAsking] = useState<Ask | null>(null);
  const sellPath = `${base}/sell`;

  /** Change a filter: back to the first page, nothing selected. */
  const set = (changes: Record<string, string | null>) => {
    setSelected([]);
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.delete('page');
      next.delete('item');
      for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k);
      return next;
    }, { replace: true });
  };
  useEffect(() => { const timer = setTimeout(() => setSent(q.trim()), 300); return () => clearTimeout(timer); }, [q]);
  useEffect(() => { if (sent !== (params.get('q') ?? '')) set({ q: sent }); }, [sent]); // eslint-disable-line react-hooks/exhaustive-deps

  const request = item ? { item } : { status: status || undefined, q: sent || undefined, sort, attention: attention || undefined, category_id: category || undefined, page };
  const query = useQuery({
    queryKey: ['my-listings', request],
    queryFn: async () => (await api.get<MyListings>('/listings/mine', { params: request })).data,
    placeholderData: keepPreviousData,
  });
  const { one, many } = useListingActions(() => { setAsking(null); setSelected([]); });
  const run = (action: Action, id: string) => one.mutate({ action, id });
  const filtered = !!(status || sent || attention || item || category);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const check = (l: MyListing) => (l.status === 'removed' || l.status === 'archived' ? null : (
    <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center">
      <input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={selected.includes(l.id)} onChange={() => toggle(l.id)} aria-label={t('mine.select', { title: l.title })} />
    </label>
  ));
  const actions = (l: MyListing) => <Actions l={l} base={base} busy={one.isPending && one.variables?.id === l.id} run={(a) => run(a, l.id)} ask={(a) => setAsking({ action: a, ids: [l.id] })} extra={shop?.menu} />;
  const editable = (l: MyListing) => l.status !== 'removed' && l.status !== 'archived';

  const confirm = () => {
    if (!asking) return;
    if (asking.ids.length === 1) run(asking.action, asking.ids[0]);
    else many.mutate({ action: asking.action, ids: asking.ids });
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t('mine.title')} sub={t('mine.sub')} actions={<div className="flex flex-wrap gap-2">{shop?.header}<LinkButton to={sellPath}><PlusCircle className="h-4 w-4" aria-hidden />{t('nav.sellItem')}</LinkButton></div>} />

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li><KpiCard className="h-full" icon={Store} label={t('mine.kpi.active')} value={query.data?.summary.active} loading={!query.data} /></li>
        <li><KpiCard className="h-full" icon={Wallet} label={t('mine.kpi.value')} value={query.data && taka(query.data.summary.stock_value)} loading={!query.data} /></li>
        <li><KpiCard className="h-full" icon={ShoppingBag} label={t('mine.kpi.orders')} value={query.data?.summary.orders_in_progress} loading={!query.data} to={base === '/app' ? '/app/sales' : '/shop/orders'} /></li>
        <li><KpiCard className="h-full" icon={TriangleAlert} label={t('mine.kpi.attention')} value={query.data?.summary.needs_attention} loading={!query.data} tone={query.data?.summary.needs_attention ? 'warn' : 'default'} hint={t('mine.kpi.attentionHint')} to={`${base}/listings?attention=1`} /></li>
      </ul>

      {item ? (
        <Alert tone="primary" action={<Button size="sm" variant="secondary" onClick={() => set({})}>{t('mine.showAll')}</Button>}>{t('mine.oneOnly')}</Alert>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('mine.filter')}>
            {STATUSES.map((s) => <button type="button" key={s} className="chip min-h-11" aria-pressed={!attention && status === s} onClick={() => set({ status: s, attention: null })}>{t(s ? `mine.status.${s === 'deleted' ? 'archived' : s}` : 'mine.all')}</button>)}
            <button type="button" className="chip min-h-11" aria-pressed={attention} onClick={() => set({ attention: attention ? null : '1', status: null })}>{t('mine.kpi.attention')}</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden />
              <Input type="search" className="!pl-9" maxLength={100} aria-label={t('mine.search')} placeholder={t('mine.search')} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Select className="!w-auto" aria-label={t('ui.sortBy')} value={sort} onChange={(e) => set({ sort: e.target.value === 'newest' ? null : e.target.value })}>
              {SORTS.map((s) => <option key={s} value={s}>{t(`mine.sort.${s}`)}</option>)}
            </Select>
            {shop && <SavedViews storageKey="shop-listings" current={{ status, sort, attention, q: sent }}
              onApply={(v) => { setQ(v.q); setSent(v.q); set({ q: v.q, status: v.status, sort: v.sort === 'newest' ? null : v.sort, attention: v.attention ? '1' : null }); }} />}
            <div className="ml-auto flex" role="group" aria-label={t('mine.layout')}>
              {([['grid', LayoutGrid], ['table', Rows3]] as const).map(([v, Icon]) => (
                <button type="button" key={v} className={`icon-btn ${view === v ? 'bg-primary/12 text-primary' : ''}`} aria-pressed={view === v} aria-label={t(`mine.${v}`)} title={t(`mine.${v}`)}
                  onClick={() => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } }}><Icon className="h-5 w-5" aria-hidden /></button>
              ))}
            </div>
          </div>
        </div>
      )}

      {category && !item && <CategoryNote id={category} onClear={() => set({ category: null })} />}

      {selected.length > 0 && (
        <div className="card sticky top-[calc(var(--header-h,4rem)+0.5rem)] z-20 flex flex-wrap items-center gap-2 border-primary p-3" role="group" aria-label={t('mine.selected', { n: num(selected.length) })}>
          <span className="mr-auto text-sm font-semibold">{t('mine.selected', { n: num(selected.length) })}</span>
          <Button size="sm" variant="secondary" loading={many.isPending && many.variables?.action === 'pause'} onClick={() => many.mutate({ action: 'pause', ids: selected })}>{t('mine.pause')}</Button>
          <Button size="sm" variant="secondary" loading={many.isPending && many.variables?.action === 'resume'} onClick={() => many.mutate({ action: 'resume', ids: selected })}>{t('mine.resume')}</Button>
          <Button size="sm" variant="secondary" onClick={() => setAsking({ action: 'mark_sold', ids: selected })}>{t('mine.markSold')}</Button>
          <Button size="sm" variant="danger" onClick={() => setAsking({ action: 'delete', ids: selected })}>{t('mine.delete')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>{t('mine.clearSelection')}</Button>
        </div>
      )}

      <QueryState query={query} isEmpty={(d) => !d.items.length} loading={<Loading rows={3} className="h-32" />}
        empty={filtered
          ? <EmptyState title={t('common.noResults')} action={<Button variant="secondary" onClick={() => { setQ(''); setSent(''); set({ q: null, status: null, attention: null, category: null }); }}>{t('listing.clear')}</Button>} />
          : <EmptyState icon={<Store className="h-7 w-7" />} title={t('mine.empty')} hint={t('mine.emptyHint')} action={<LinkButton to={sellPath}>{t('nav.sellItem')}</LinkButton>} />}>
        {(d) => (
          <div className="space-y-4">
            {view === 'table' ? (
              <DataTable label={t('mine.title')} actionsLabel={t('common.actions')} rows={d.items} rowKey={(l) => l.id} actions={actions}
                columns={[
                  { header: t('listing.title'), cell: (l) => <span className="flex items-center gap-2" data-entity-id={l.id}>{check(l)}<Thumb l={l} /><span className="min-w-0 break-words font-semibold">{l.title}</span></span> },
                  { header: t('listing.price'), numeric: true, cell: (l) => taka(l.price) },
                  { header: t('listing.stock'), numeric: !shop, cell: (l) => (shop && editable(l) ? shop.stock(l) : num(l.quantity)) },
                  { header: t('mine.statusLabel'), cell: (l) => <><Status l={l} />{l.removed_reason && <span className="mt-1 block text-xs text-danger">{t('mine.reason', { reason: l.removed_reason })}</span>}</> },
                  { header: t('mine.col.views'), numeric: true, cell: (l) => num(l.view_count) },
                  { header: t('mine.col.orders'), numeric: true, cell: (l) => num(l.orders_count) },
                  { header: t('mine.col.saved'), numeric: true, cell: (l) => num(l.wishlist_count) },
                  { header: t('mine.col.listed'), nowrap: true, cell: (l) => dateFmt(l.created_at) },
                  { header: t('mine.col.updated'), nowrap: true, cell: (l) => dateFmt(l.updated_at) },
                ]} />
            ) : (
              <ul className="grid gap-3 xl:grid-cols-2">
                {d.items.map((l) => (
                  <li key={l.id} data-entity-id={l.id} className="card flex flex-col gap-3 p-4">
                    <div className="flex items-start gap-3">
                      {check(l)}
                      <Thumb l={l} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 break-words font-semibold">{l.title}</h2><Status l={l} /></div>
                        <p className="flex flex-wrap items-baseline gap-x-3 text-sm"><span className="text-base font-bold text-primary">{taka(l.price)}</span>{!(shop && editable(l)) && <span className="text-muted-fg">{t('mine.stock', { n: num(l.quantity) })}</span>}</p>
                        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-fg"><span>{t('mine.views', { count: l.view_count, n: num(l.view_count) })}</span><span>{t('mine.orders', { count: l.orders_count, n: num(l.orders_count) })}</span><span>{t('mine.saved', { n: num(l.wishlist_count) })}</span></p>
                        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-fg"><span>{t('mine.listed', { date: dateFmt(l.created_at) })}</span><span>{t('mine.updated', { date: dateFmt(l.updated_at) })}</span></p>
                      </div>
                    </div>
                    {shop && editable(l) && <div className="flex items-center gap-2 text-sm"><span className="text-muted-fg" aria-hidden>{t('listing.stock')}</span>{shop.stock(l)}</div>}
                    {l.removed_reason && <Alert tone="danger">{t('mine.reason', { reason: l.removed_reason })}</Alert>}
                    {l.status === 'active' && !l.images.length && <p className="text-sm text-warn">{t('mine.noPhoto')}</p>}
                    <div className="mt-auto flex flex-wrap items-center justify-end gap-2 empty:hidden">{actions(l)}</div>
                  </li>
                ))}
              </ul>
            )}
            {d.total > d.page_size && <Pagination page={d.page} pages={Math.ceil(d.total / d.page_size)} onPage={(p) => { setSelected([]); setParams((old) => { const next = new URLSearchParams(old); next.set('page', String(p)); return next; }); }} />}
          </div>
        )}
      </QueryState>

      <ConfirmDialog
        open={!!asking} onClose={() => setAsking(null)} onConfirm={confirm} busy={one.isPending || many.isPending} danger={asking?.action === 'delete'}
        title={asking ? t(`mine.ask.${asking.action}`, { count: asking.ids.length, n: num(asking.ids.length) }) : ''}
        body={asking ? t(`mine.ask.${asking.action}Body`) : ''}
        confirmLabel={asking?.action === 'delete' ? t('mine.delete') : t('mine.markSold')} />
    </div>
  );
}
