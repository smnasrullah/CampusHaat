import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, PlusCircle, Search, Store, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge, Button, EmptyState, ErrorState, Input, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { DataTable } from '@/components/ui/DataTable';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage, type Listing, type Order, type Page } from '@/lib/api';
import { toast } from '@/lib/toast';
import { OrdersList } from '@/pages/user/OrderPages';
import { SellForm } from '@/pages/user/SellForm';
import { useAuth } from '@/store/auth';
import { ShopOverview } from './ShopOverview';

/** The shop's day as columns: what needs the counter first is on the left (on a phone, on top). */
const QUEUE = [
  { key: 'new', statuses: ['placed'] },
  { key: 'prepare', statuses: ['seller_accepted'] },
  { key: 'waiting', statuses: ['awaiting_courier_selection', 'awaiting_fee_payment', 'fee_verifying', 'courier_assigned', 'ready_for_pickup'] },
  { key: 'moving', statuses: ['picked_up_by_courier', 'out_for_delivery', 'delivered', 'disputed'] },
] as const;

function QueueCard({ o }: { o: Order }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: object }) => api.post(`/orders/${o.id}/${path}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders'] }),
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const step = o.status === 'placed' ? { path: 'accept', label: t('order.accept') } : o.status === 'seller_accepted' ? { path: 'ready', label: t('order.ready') } : null;
  return (
    <li className="card space-y-2 p-3">
      <Link to={`/shop/orders/${o.id}`} className="block space-y-1 rounded-md">
        <span className="flex items-center justify-between gap-2"><span className="font-mono text-xs text-muted-fg">{o.order_no}</span><b className="tabular-nums">{taka(o.items_total)}</b></span>
        <span className="line-clamp-2 break-words text-sm font-semibold">{o.items.map((i) => `${i.title_snapshot} × ${num(i.quantity)}`).join(', ')}</span>
        <span className="block text-xs text-muted-fg">{dateFmt(o.created_at)}</span>
      </Link>
      <Badge tone={o.status === 'disputed' ? 'danger' : o.status === 'placed' ? 'warn' : 'primary'}>{t(`order.status.${o.status}`)}</Badge>
      {step && (
        <div className="flex gap-2">
          <Button size="sm" className="flex-1" loading={act.isPending && act.variables?.path === step.path} onClick={() => act.mutate({ path: step.path })}>{step.label}</Button>
          {o.status === 'placed' && <Button size="sm" variant="ghost" loading={act.isPending && act.variables?.path === 'reject'} onClick={() => act.mutate({ path: 'reject', body: { reason: null } })}>{t('order.reject')}</Button>}
        </div>
      )}
    </li>
  );
}

export function ShopHome() {
  const { t } = useTranslation();
  const orders = useQuery({ queryKey: ['orders', 'seller'], queryFn: async () => (await api.get<Order[]>('/orders', { params: { as: 'seller' } })).data, refetchInterval: 15000 });
  return (
    <div>
      <PageHeader title={t('shop.queue')} actions={<LinkButton to="/shop/sell"><PlusCircle className="h-4 w-4" aria-hidden />{t('shop.addListing')}</LinkButton>} />
      <ShopOverview />
      <h2 className="mb-2 text-base font-semibold">{t('dash.shop.board')}</h2>
      <QueryState query={orders} isEmpty={(d) => !d.some((o) => QUEUE.some((q) => (q.statuses as readonly string[]).includes(o.status)))}
        loading={<Loading rows={4} grid="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" className="h-48" />}
        empty={<EmptyState icon={<Store className="h-7 w-7" />} title={t('shop.queueEmpty')} hint={t('shop.queueEmptyHint')} action={<LinkButton to="/shop/listings">{t('nav.listings')}</LinkButton>} />}>
        {(data) => (
          <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {QUEUE.map((q) => {
              const rows = data.filter((o) => (q.statuses as readonly string[]).includes(o.status));
              return (
                <section key={q.key} aria-labelledby={`q-${q.key}`} className="rounded-[var(--radius)] bg-muted/60 p-2">
                  <h2 id={`q-${q.key}`} className="flex items-center justify-between px-1 py-2 text-sm font-bold">{t(`shop.column.${q.key}`)}<Badge tone={q.key === 'new' && rows.length ? 'warn' : 'primary'}>{num(rows.length)}</Badge></h2>
                  {rows.length ? <ul className="space-y-2">{rows.map((o) => <QueueCard key={o.id} o={o} />)}</ul> : <p className="px-1 pb-2 text-sm text-muted-fg">{t('shop.columnEmpty')}</p>}
                </section>
              );
            })}
          </div>
        )}
      </QueryState>
    </div>
  );
}

export const ShopOrders = () => <OrdersList as="seller" basePath="/shop/orders" allow={['seller']} />;

export function ShopListings() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const [q, setQ] = useState('');
  const query = useQuery({ queryKey: ['my-listings', me.id], queryFn: async () => (await api.get<Page<Listing>>('/listings', { params: { seller_id: me.id, page_size: 100 } })).data });
  return (
    <div>
      <PageHeader title={t('nav.listings')} actions={<LinkButton to="/shop/sell"><PlusCircle className="h-4 w-4" aria-hidden />{t('shop.addListing')}</LinkButton>} />
      {!query.data && query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : (
        <QueryState query={query} isEmpty={(d) => !d.items.length} loading={<Loading rows={5} />}
          empty={<EmptyState icon={<Store className="h-7 w-7" />} title={t('shop.noListings')} action={<LinkButton to="/shop/sell">{t('shop.addListing')}</LinkButton>} />}>
          {(d) => {
            const rows = d.items.filter((l) => `${l.title} ${l.author ?? ''} ${l.isbn ?? ''}`.toLowerCase().includes(q.toLowerCase()));
            return (
              <div className="space-y-3">
                <div className="relative max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden /><Input type="search" className="!pl-9" aria-label={t('shop.findListing')} placeholder={t('shop.findListing')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
                {d.total > d.items.length && <p className="text-sm text-muted-fg">{t('common.showingFirst', { n: num(d.items.length), total: num(d.total) })}</p>}
                {rows.length ? (
                  <DataTable label={t('nav.listings')} actionsLabel={t('common.actions')} rows={rows} rowKey={(l) => l.id}
                    columns={[
                      { header: t('listing.title'), cell: (l) => {
                        const Icon = l.kind === 'book' ? BookOpen : Wrench;
                        return <span className="flex items-center gap-3">{l.images[0] ? <img src={l.images[0].thumb_url} alt="" width={48} height={48} loading="lazy" className="h-12 w-12 shrink-0 rounded-md object-cover" /> : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-md bg-muted"><Icon className="h-5 w-5 text-muted-fg" aria-hidden /></span>}<span className="min-w-0"><span className="block break-words font-semibold">{l.title}</span>{l.author && <span className="block text-xs font-normal text-muted-fg">{l.author}</span>}</span></span>;
                      } },
                      { header: t('listing.condition'), cell: (l) => t(`listing.conditions.${l.condition}`) },
                      { header: t('listing.price'), numeric: true, cell: (l) => taka(l.price) },
                      { header: t('listing.stock'), numeric: true, cell: (l) => (l.quantity > 0 ? num(l.quantity) : <Badge tone="danger">{t('listing.soldOut')}</Badge>) },
                    ]}
                    actions={(l) => <LinkButton to={`/listing/${l.id}`} size="sm" variant="secondary">{t('common.view')}</LinkButton>} />
                ) : <EmptyState title={t('common.noResults')} action={<Button variant="secondary" onClick={() => setQ('')}>{t('listing.clear')}</Button>} />}
              </div>
            );
          }}
        </QueryState>
      )}
    </div>
  );
}
export const ShopSell = SellForm;
