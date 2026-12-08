/** Inventory: stock levels with their warn levels (/shop/inventory, /low) and one item's history (/:id). */
import '@/i18n/shop';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { History, PackageCheck, PlusCircle, Search, Store } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge, EmptyState, Input, LinkButton, PageHeader, Pagination, QueryState } from '@/components/ui';
import { DataTable } from '@/components/ui/DataTable';
import { dateFmt, num, taka } from '@/i18n';
import { api, type Page } from '@/lib/api';
import { LevelInput, StockInput } from './StockFields';

interface Level { id: string; title: string; status: string; price: string; quantity: number; low_stock_at: number | null; level: number; low: boolean }
interface Movement { change: number; quantity_after: number; reason: string; by: string; order_id: string | null; order_no: string | null; at: string }

const SIZE = 50;

export function StockLevels({ low = false }: { low?: boolean }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [sent, setSent] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => { const timer = setTimeout(() => { setSent(q.trim()); setPage(1); }, 300); return () => clearTimeout(timer); }, [q]);
  useEffect(() => setPage(1), [low]);
  const query = useQuery({
    queryKey: ['shop', 'stock', low, sent, page],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get<Page<Level> & { default_level: number }>('/shop/stock', { params: { low: low || undefined, q: sent || undefined, page, page_size: SIZE } })).data,
  });
  const tab = (to: string, on: boolean, label: string) => <Link to={to} className="chip min-h-11" aria-current={on ? 'page' : undefined}>{label}</Link>;
  return (
    <div className="space-y-4">
      <PageHeader title={t('shop.inv.title')} sub={t('shop.inv.sub')} />
      <nav aria-label={t('shop.inv.views')} className="flex flex-wrap gap-2">
        {tab('/shop/inventory', !low, t('shop.inv.all'))}
        {tab('/shop/inventory/low', low, t('shop.inv.low'))}
      </nav>
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden />
        <Input type="search" className="!pl-9" maxLength={100} aria-label={t('shop.inv.search')} placeholder={t('shop.inv.search')} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <QueryState query={query} isEmpty={(d) => d.total === 0}
        empty={sent ? <EmptyState title={t('common.noResults')} />
          : low ? <EmptyState icon={<PackageCheck className="h-7 w-7" />} title={t('shop.inv.lowEmpty')} hint={t('shop.inv.lowEmptyHint')} />
          : <EmptyState icon={<Store className="h-7 w-7" />} title={t('shop.inv.empty')} hint={t('shop.inv.emptyHint')} action={<LinkButton to="/shop/sell"><PlusCircle className="h-4 w-4" aria-hidden />{t('shop.addListing')}</LinkButton>} />}>
        {(d) => (
          <div className="space-y-3">
            <DataTable label={t(low ? 'shop.inv.low' : 'shop.inv.all')} rows={d.items} rowKey={(x) => x.id} actionsLabel={t('common.actions')}
              actions={(x) => <LinkButton to={`/shop/inventory/${x.id}`} size="sm" variant="secondary" aria-label={t('shop.inv.historyOf', { title: x.title })}><History className="h-4 w-4" aria-hidden />{t('shop.inv.history')}</LinkButton>}
              columns={[
                { header: t('shop.print.item'), cell: (x) => <span className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-words font-semibold">{x.title}</span>{x.low && <Badge tone={x.quantity === 0 ? 'danger' : 'warn'}>{t(x.quantity === 0 ? 'listing.soldOut' : 'shop.inv.lowBadge')}</Badge>}{x.status === 'paused' && <Badge tone="muted">{t('mine.status.paused')}</Badge>}</span> },
                { header: t('shop.inv.inStock'), cell: (x) => <StockInput item={x} /> },
                { header: t('shop.inv.warnAt'), cell: (x) => <LevelInput item={x} fallback={d.default_level} /> },
                { header: t('shop.print.price'), numeric: true, cell: (x) => taka(x.price) },
              ]} />
            <p className="text-sm text-muted-fg">{t('shop.inv.defaultNote', { n: num(d.default_level) })}</p>
            {d.total > SIZE && <Pagination page={page} pages={Math.ceil(d.total / SIZE)} onPage={setPage} />}
          </div>
        )}
      </QueryState>
    </div>
  );
}

export function StockHistory({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['shop', 'stock-history', id], queryFn: async () => (await api.get<{ title: string; quantity: number; items: Movement[] }>(`/shop/stock/${id}/history`)).data });
  return (
    <div className="space-y-4">
      <PageHeader title={query.data?.title ?? t('shop.inv.historyTitle')} sub={query.data && t('shop.inv.now', { n: num(query.data.quantity) })}
        actions={<LinkButton to="/shop/inventory" variant="secondary">{t('shop.inv.back')}</LinkButton>} />
      <QueryState query={query} isEmpty={(d) => !d.items.length} empty={<EmptyState icon={<History className="h-7 w-7" />} title={t('shop.inv.historyEmpty')} hint={t('shop.inv.historyEmptyHint')} />}>
        {(d) => (
          <DataTable label={t('shop.inv.historyTitle')} rows={d.items} rowKey={(m) => `${m.at}-${m.quantity_after}-${m.change}`} actionsLabel={t('common.actions')} pageSize={25}
            columns={[
              { header: t('shop.inv.why'), cell: (m) => <><span>{t(`shop.inv.reason.${m.reason}`)}</span>{m.order_id && <> <Link to={`/shop/orders/${m.order_id}`} className="font-mono text-xs text-primary underline">{m.order_no}</Link></>}</> },
              { header: t('shop.inv.change'), numeric: true, cell: (m) => <span className={m.change < 0 ? 'text-danger' : 'text-success'}>{m.change > 0 ? '+' : '-'}{num(Math.abs(m.change))}</span> },
              { header: t('shop.inv.after'), numeric: true, cell: (m) => num(m.quantity_after) },
              { header: t('shop.inv.who'), cell: (m) => t(`shop.inv.by.${m.by}`) },
              { header: t('common.date'), nowrap: true, cell: (m) => dateFmt(m.at) },
            ]} />
        )}
      </QueryState>
    </div>
  );
}
