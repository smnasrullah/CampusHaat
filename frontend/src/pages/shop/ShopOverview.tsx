import { AlertTriangle, BarChart3, ClipboardList, MessageSquare, PackageCheck, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Chart } from '@/components/dash/Chart';
import { ChartCard } from '@/components/dash/ChartCard';
import { KpiCard } from '@/components/dash/KpiCard';
import { EmptyState, QueryState } from '@/components/ui';
import { num, taka } from '@/i18n';
import { dayLabel } from '@/lib/chartFormat';
import { useShopDashboard, type ShopDashboard } from '@/lib/dashboards';
import { useUnreadMessages } from '@/lib/realtime';

function Body({ d }: { d: ShopDashboard }) {
  const { t } = useTranslation();
  const unread = useUnreadMessages();
  const inProgress = Object.values(d.orders_by_status).reduce((s, n) => s + n, 0);
  const sales = d.sales_by_day.map((x) => ({ date: x.date, sales: Number(x.value) }));
  const nothing = d.orders_30d === 0;
  return (
    <div className="mb-6 space-y-4">
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li><KpiCard className="h-full" icon={ClipboardList} label={t('dash.shop.kpiNew')} value={d.orders_by_status.placed ?? 0} tone={(d.orders_by_status.placed ?? 0) ? 'warn' : 'default'} hint={t('dash.shop.inProgress', { n: num(inProgress) })} to="/shop/orders/incoming" /></li>
        <li><KpiCard className="h-full" icon={Wallet} label={t('dash.shop.kpiSales')} value={taka(d.sales_30d)} hint={t('dash.shop.orders30', { n: num(d.orders_30d) })} series={sales.map((s) => s.sales)} trendLabel={t('dash.shop.salesTrend')} /></li>
        <li><KpiCard className="h-full" icon={AlertTriangle} label={t('dash.shop.kpiLow')} value={d.low_stock_count} tone={d.low_stock_count ? 'danger' : 'default'} hint={t('dash.shop.lowHint', { n: num(d.low_stock_limit) })} to="/shop/inventory/low" /></li>
        <li><KpiCard className="h-full" icon={MessageSquare} label={t('dash.shop.kpiMessages')} value={unread} tone={unread ? 'warn' : 'default'} to="/app/messages" /></li>
      </ul>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard title={t('dash.shop.sales')} sub={t('dash.shop.salesSub')} empty={nothing} emptyIcon={BarChart3} emptyTitle={t('dash.shop.salesEmpty')} emptyHint={t('dash.shop.salesEmptyHint')}>
          <Chart kind="area" data={sales} xKey="date" xFormat={dayLabel} format={taka} height={220} series={[{ key: 'sales', label: t('dash.shop.kpiSales'), tone: 'primary' }]}
            summary={t('dash.shop.salesSummary', { total: taka(d.sales_30d), n: num(d.orders_30d) })} />
        </ChartCard>
        <div className="space-y-4">
          <section aria-labelledby="low-h" className="card p-4">
            <h2 id="low-h" className="mb-3 text-base font-semibold">{t('dash.shop.low')}</h2>
            {d.low_stock.length ? (
              <ul className="divide-y divide-border">
                {d.low_stock.map((l) => <li key={l.id} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0"><Link to={`/shop/inventory/${l.id}`} className="min-w-0 truncate font-medium hover:underline">{l.title}</Link><b className={l.quantity === 0 ? 'text-danger' : 'text-warn'}>{l.quantity === 0 ? t('listing.soldOut') : t('dash.shop.left', { n: num(l.quantity) })}</b></li>)}
              </ul>
            ) : <EmptyState icon={<PackageCheck className="h-7 w-7" />} title={t('dash.shop.lowEmpty')} />}
          </section>
          <section aria-labelledby="top-h" className="card p-4">
            <h2 id="top-h" className="mb-3 text-base font-semibold">{t('dash.shop.top')}</h2>
            {d.top_listings.length ? (
              <ol className="space-y-2">{d.top_listings.map((l) => <li key={l.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate">{l.title}</span><span className="shrink-0 tabular-nums text-muted-fg">{t('dash.shop.units', { n: num(l.units) })} · <b className="text-fg">{taka(l.revenue)}</b></span></li>)}</ol>
            ) : <p className="text-sm text-muted-fg">{t('dash.shop.topEmpty')}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}

/** The shop's first screen: what needs the counter, what sold, what is running out. */
export function ShopOverview() {
  const query = useShopDashboard();
  return <QueryState query={query} compact loading={<ul className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <li key={i}><KpiCard label="" loading /></li>)}</ul>}>{(d) => <Body d={d} />}</QueryState>;
}
