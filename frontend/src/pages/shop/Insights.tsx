/** Insights: sales (/shop/insights), top items (/items) and returning customers (/customers). Real orders only. */
import '@/i18n/shop';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { BarChart3, ClipboardList, Download, Package, Timer, Users, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Chart } from '@/components/dash/Chart';
import { ChartCard } from '@/components/dash/ChartCard';
import { KpiCard } from '@/components/dash/KpiCard';
import { Button, EmptyState, OrderStatusBadge, PageHeader, QueryState, Select } from '@/components/ui';
import { DataTable } from '@/components/ui/DataTable';
import { num, taka } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { dayLabel } from '@/lib/chartFormat';
import { saveFile } from '@/lib/download';
import { toast } from '@/lib/toast';

interface Data {
  revenue: string; orders: number; series: { date: string; orders: number; revenue: string }[]; by_status: Record<string, number>;
  top_items: { listing_id: string; title: string; units: number; revenue: string }[];
  customers: { total: number; repeat: number; top: { first_name: string; orders: number }[] };
  prep_minutes: number | null; prep_orders: number;
}
export type InsightView = 'sales' | 'items' | 'customers';

const PERIODS = [7, 30, 90, 365];

export function ShopInsights({ view }: { view: InsightView }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const days = PERIODS.includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
  const by = params.get('by') === 'week' ? 'week' : 'day';
  const set = (key: string, value: string) => setParams((p) => { const next = new URLSearchParams(p); next.set(key, value); return next; }, { replace: true });

  const query = useQuery({ queryKey: ['shop', 'insights', days, by], placeholderData: keepPreviousData, queryFn: async () => (await api.get<Data>('/shop/insights', { params: { days, by } })).data });
  const download = useMutation({
    mutationFn: async () => (await api.get<Blob>('/shop/insights.csv', { params: { report: view, days, by }, responseType: 'blob' })).data,
    onSuccess: (blob) => saveFile(blob, `campushaat-${view}-${days}d.csv`),
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const tab = (v: InsightView, to: string) => (
    <Link to={{ pathname: to, search: `?days=${days}` }} className="chip min-h-11" aria-current={v === view ? 'page' : undefined}>{t(`shop.ins.view.${v}`)}</Link>
  );
  const empty = (title: string, hint: string) => <EmptyState icon={<BarChart3 className="h-7 w-7" />} title={title} hint={hint} />;

  return (
    <div className="space-y-4">
      <PageHeader title={t(`shop.ins.view.${view}`)} sub={t('shop.ins.sub')}
        actions={<Button variant="secondary" loading={download.isPending} onClick={() => download.mutate()}><Download className="h-4 w-4" aria-hidden />{t('shop.imp.download')}</Button>} />
      <nav aria-label={t('shop.ins.views')} className="flex flex-wrap gap-2">
        {tab('sales', '/shop/insights')}{tab('items', '/shop/insights/items')}{tab('customers', '/shop/insights/customers')}
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        <Select className="!w-auto" aria-label={t('shop.ins.period')} value={days} onChange={(e) => set('days', e.target.value)}>
          {PERIODS.map((p) => <option key={p} value={p}>{t('shop.ins.last', { n: num(p) })}</option>)}
        </Select>
        {view === 'sales' && (
          <div className="flex gap-2" role="group" aria-label={t('shop.ins.grouping')}>
            {(['day', 'week'] as const).map((g) => <button type="button" key={g} className="chip min-h-11" aria-pressed={by === g} onClick={() => set('by', g)}>{t(`shop.ins.by.${g}`)}</button>)}
          </div>
        )}
      </div>

      <QueryState query={query}>
        {(d) => view === 'items' ? (
          d.top_items.length ? (
            <DataTable label={t('shop.ins.view.items')} rows={d.top_items} rowKey={(i) => i.listing_id} actionsLabel={t('common.actions')}
              columns={[
                { header: t('shop.print.item'), cell: (i) => <Link to={`/shop/inventory/${i.listing_id}`} className="font-semibold hover:underline">{i.title}</Link> },
                { header: t('shop.ins.units'), numeric: true, cell: (i) => num(i.units), sort: (i) => i.units },
                { header: t('shop.ins.revenue'), numeric: true, cell: (i) => taka(i.revenue), sort: (i) => Number(i.revenue) },
              ]} />
          ) : empty(t('shop.ins.itemsEmpty'), t('shop.ins.emptyHint'))
        ) : view === 'customers' ? (
          d.customers.top.length ? (
            <div className="space-y-3">
              <p className="text-sm">{t('shop.ins.cameBack', { repeat: num(d.customers.repeat), total: num(d.customers.total) })}</p>
              <DataTable label={t('shop.ins.view.customers')} rows={d.customers.top} rowKey={(c) => `${d.customers.top.indexOf(c)}`} actionsLabel={t('common.actions')}
                columns={[
                  { header: t('shop.ins.customer'), cell: (c) => c.first_name },
                  { header: t('shop.ins.orders'), numeric: true, cell: (c) => num(c.orders) },
                ]} />
              <p className="text-sm text-muted-fg">{t('shop.ins.privacy')}</p>
            </div>
          ) : <EmptyState icon={<Users className="h-7 w-7" />} title={t('shop.ins.customersEmpty')} hint={t('shop.ins.customersEmptyHint')} />
        ) : (
          <div className="space-y-4">
            <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <li><KpiCard className="h-full" icon={Wallet} label={t('shop.ins.revenue')} value={taka(d.revenue)} /></li>
              <li><KpiCard className="h-full" icon={ClipboardList} label={t('shop.ins.completed')} value={d.orders} /></li>
              <li><KpiCard className="h-full" icon={Timer} label={t('shop.ins.prep')} value={d.prep_minutes === null ? '—' : t('shop.ins.minutes', { n: num(d.prep_minutes) })}
                hint={d.prep_orders ? t('shop.ins.prepHint', { n: num(d.prep_orders) }) : t('shop.ins.prepNone')} /></li>
              <li><KpiCard className="h-full" icon={Package} label={t('shop.ins.repeat')} value={d.customers.repeat} to={`/shop/insights/customers?days=${days}`} /></li>
            </ul>
            <ChartCard title={t('shop.ins.chart')} sub={t('shop.ins.chartSub')} empty={d.orders === 0} emptyIcon={BarChart3} emptyTitle={t('shop.ins.salesEmpty')} emptyHint={t('shop.ins.emptyHint')}>
              <Chart kind="bar" data={d.series.map((p) => ({ date: p.date, sales: Number(p.revenue) }))} xKey="date" xFormat={dayLabel} format={taka} height={240}
                series={[{ key: 'sales', label: t('shop.ins.revenue'), tone: 'primary' }]} summary={t('shop.ins.summary', { total: taka(d.revenue), n: num(d.orders) })} />
            </ChartCard>
            {Object.keys(d.by_status).length > 0 && (
              <section aria-labelledby="status-h" className="card p-4">
                <h2 id="status-h" className="mb-3 text-base font-semibold">{t('shop.ins.byStatus')}</h2>
                <ul className="flex flex-wrap gap-x-5 gap-y-2">
                  {Object.entries(d.by_status).map(([status, n]) => <li key={status} className="flex items-center gap-2"><OrderStatusBadge status={status} /><b className="tabular-nums">{num(n)}</b></li>)}
                </ul>
              </section>
            )}
          </div>
        )}
      </QueryState>
    </div>
  );
}
