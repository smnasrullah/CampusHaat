import '@/i18n/audit';
import { BadgeCheck, BarChart3, CreditCard, Flag, Package, Users, Wallet } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Chart } from '@/components/dash/Chart';
import { ChartCard } from '@/components/dash/ChartCard';
import { KpiCard } from '@/components/dash/KpiCard';
import { PageHeader, QueryState } from '@/components/ui';
import { num, taka } from '@/i18n';
import { api } from '@/lib/api';
import { dayLabel } from '@/lib/chartFormat';
import { useAdminDashboard, type AdminDashboard } from '@/lib/dashboards';

/** Every queue an admin works through, and where it is handled (the counts come from /admin/stats). */
const QUEUES: Record<string, string> = {
  kyc_pending: '/admin/kyc', applications_pending: '/admin/applications', payments_to_verify: '/admin/payments', payouts_pending: '/admin/payouts', refunds_pending: '/admin/refunds',
  recovery_pending: '/admin/recovery', email_claims_pending: '/admin/email-claims', reports_open: '/admin/reports', contract_disputes: '/admin/contracts',
};
const ACTIVE_HINT = new Set(['kyc_pending', 'payments_to_verify', 'reports_open']);

function hours(h: number | null, t: TFunction) {
  if (h === null) return '—';
  return h < 48 ? t('dash.admin.hours', { n: num(Math.max(1, Math.round(h))) }) : t('dash.admin.days', { n: num(Math.round(h / 24)) });
}

function Body({ d, stats }: { d: AdminDashboard; stats: Record<string, number> | undefined }) {
  const { t } = useTranslation();
  const signups = d.signups_by_day.map((x) => ({ date: x.date, user: x.user, delivery: x.delivery, shop: x.shop }));
  const signupTotals = signups.map((x) => x.user + x.delivery + x.shop);
  const signups30 = signupTotals.reduce((s, n) => s + n, 0);
  const gmv = d.gmv_by_day.map((x) => ({ date: x.date, gmv: Number(x.value) }));
  const live = Object.entries(d.orders_by_status).filter(([s]) => !['completed', 'cancelled', 'seller_rejected', 'refunded'].includes(s)).reduce((s, [, n]) => s + n, 0);
  const statuses = Object.entries(d.orders_by_status).sort((a, b) => b[1] - a[1]).map(([status, n]) => ({ status: t(`order.status.${status}`, { defaultValue: status }), n }));
  const attention = Object.entries(QUEUES).map(([k, to]) => ({ k, to, n: stats?.[k] ?? 0 })).sort((a, b) => b.n - a.n);
  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-6">
        <li><KpiCard className="h-full" icon={Users} label={t('dash.admin.kpiSignups')} value={signups30} hint={t('dash.admin.last30')} series={signupTotals} trendLabel={t('dash.admin.signupsTrend')} to="/admin/users" /></li>
        <li><KpiCard className="h-full" icon={BadgeCheck} label={t('dash.admin.kpiKyc')} value={d.kyc_queue.count} tone={d.kyc_queue.count ? 'warn' : 'default'} hint={d.kyc_queue.count ? t('dash.admin.oldest', { v: hours(d.kyc_queue.oldest_hours, t) }) : t('dash.admin.noWait')} to="/admin/kyc" /></li>
        <li><KpiCard className="h-full" icon={Package} label={t('dash.admin.kpiOrders')} value={live} hint={t('dash.admin.ordersTotal', { n: num(Object.values(d.orders_by_status).reduce((s, n) => s + n, 0)) })} to="/admin/orders" /></li>
        <li><KpiCard className="h-full" icon={BarChart3} label={t('dash.admin.kpiGmv')} value={taka(d.gmv_30d)} hint={t('dash.admin.gmvTotal', { v: taka(d.gmv_total) })} series={gmv.map((g) => g.gmv)} trendLabel={t('dash.admin.gmvTrend')} /></li>
        <li><KpiCard className="h-full" icon={CreditCard} label={t('dash.admin.kpiFees')} value={taka(d.fees.collected)} hint={t('dash.admin.feesPaid', { v: taka(d.fees.paid_to_couriers) })} to="/admin/payouts" /></li>
        <li><KpiCard className="h-full" icon={Flag} label={t('dash.admin.kpiReports')} value={d.reports_open} tone={d.reports_open ? 'danger' : 'default'} hint={t('dash.admin.supportOpen', { n: num(d.support_open) })} to="/admin/reports" /></li>
      </ul>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard title={t('dash.admin.signups')} sub={t('dash.admin.last30')} empty={signups30 === 0} emptyIcon={Users} emptyTitle={t('dash.admin.signupsEmpty')} emptyHint={t('dash.admin.signupsEmptyHint')}>
          <Chart kind="bar" stacked data={signups} xKey="date" xFormat={dayLabel} format={num} height={220}
            series={[{ key: 'user', label: t('role.user'), tone: 'primary' }, { key: 'delivery', label: t('role.delivery'), tone: 'accent' }, { key: 'shop', label: t('role.shop'), tone: 'info' }]}
            summary={t('dash.admin.signupsSummary', { n: num(signups30) })} />
        </ChartCard>
        <ChartCard title={t('dash.admin.gmv')} sub={t('dash.admin.last30')} empty={Number(d.gmv_total) === 0} emptyIcon={Wallet} emptyTitle={t('dash.admin.gmvEmpty')} emptyHint={t('dash.admin.gmvEmptyHint')}>
          <Chart kind="area" data={gmv} xKey="date" xFormat={dayLabel} format={taka} height={220} series={[{ key: 'gmv', label: t('dash.admin.kpiGmv'), tone: 'primary' }]}
            summary={t('dash.admin.gmvSummary', { v: taka(d.gmv_30d) })} />
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard title={t('dash.admin.byStatus')} empty={statuses.length === 0} emptyIcon={Package} emptyTitle={t('dash.admin.byStatusEmpty')}>
          <Chart kind="bar" data={statuses} xKey="status" format={num} height={220} series={[{ key: 'n', label: t('dash.admin.orders'), tone: 'info' }]} summary={t('dash.admin.byStatusSummary', { n: num(statuses.length) })} />
        </ChartCard>
        <section aria-labelledby="queues-h" className="card p-4">
          <h2 id="queues-h" className="mb-3 text-base font-semibold">{t('dash.admin.queues')}</h2>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {attention.map((q) => (
              <li key={q.k}>
                <Link to={q.to} className="flex min-h-10 items-center justify-between gap-2 rounded-ui-md px-3 text-sm hover:bg-muted">
                  <span className="truncate">{t(`admin.stats.${q.k}`)}</span>
                  <b className={`tabular-nums ${q.n && ACTIVE_HINT.has(q.k) ? 'text-danger' : q.n ? 'text-warn' : 'text-muted-fg'}`}>{num(q.n)}</b>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

export function AdminHome() {
  const { t } = useTranslation();
  const query = useAdminDashboard();
  const stats = useQuery({ queryKey: ['admin', 'stats'], refetchInterval: 15000, queryFn: async () => (await api.get<Record<string, number>>('/admin/stats')).data });
  return (
    <div>
      <PageHeader title={t('admin.console')} sub={t('dash.admin.sub')} />
      <QueryState query={query} loading={<ul className="grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-6">{[0, 1, 2, 3, 4, 5].map((i) => <li key={i}><KpiCard label="" loading /></li>)}</ul>}>{(d) => <Body d={d} stats={stats.data} />}</QueryState>
    </div>
  );
}
