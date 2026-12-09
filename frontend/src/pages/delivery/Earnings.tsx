/** What I earned, what is on its way and what was paid, delivery by delivery and payout by payout. */
import '@/i18n/courier';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Wallet as WalletIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { Chart } from '@/components/dash/Chart';
import { ChartCard } from '@/components/dash/ChartCard';
import { Badge, Button, EmptyState, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { dateFmt, num, rating, taka } from '@/i18n';
import { api, errorMessage, type Payout, type Wallet } from '@/lib/api';
import { dayLabel } from '@/lib/chartFormat';
import { useCourierDashboard } from '@/lib/dashboards';
import { toast } from '@/lib/toast';
import { PayoutAccount } from '@/pages/user/WalletPage';

interface Job { order_id: string; order_no: string; completed_at: string | null; fee: string; platform_cut: string; net: string }
interface Earnings { earned: string; pending: string; held: string; paid: string; rating: number; completed_count: number; jobs: Job[]; payouts: Payout[] }
export type EarningsView = 'all' | 'pending' | 'paid';

const useEarnings = () => useQuery({ queryKey: ['d-earnings'], queryFn: async () => (await api.get<Earnings>('/delivery/earnings')).data });

async function saveCsv() {
  const { data } = await api.get<Blob>('/delivery/earnings.csv', { responseType: 'blob' });
  const url = URL.createObjectURL(data);
  const a = Object.assign(document.createElement('a'), { href: url, download: 'campushaat-earnings.csv' });
  a.click();
  URL.revokeObjectURL(url);
}

function Tile({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className="card p-4"><p className="text-sm text-muted-fg">{label}</p><p className={`text-2xl font-extrabold tabular-nums ${strong ? 'text-primary' : ''}`}>{taka(value)}</p></div>;
}

function Weekly({ summary }: { summary: string }) {
  const { t } = useTranslation();
  const d = useCourierDashboard().data;
  const weeks = (d?.earnings_by_week ?? []).map((w) => ({ week: w.week, earned: Number(w.value) }));
  return (
    <ChartCard title={t('dash.delivery.earnings')} sub={t('dash.delivery.earningsSub')} empty={!weeks.some((w) => w.earned > 0)} emptyIcon={WalletIcon} emptyTitle={t('dash.delivery.earningsEmpty')} emptyHint={t('dash.delivery.earningsEmptyHint')}>
      <Chart kind="bar" data={weeks} xKey="week" xFormat={dayLabel} format={taka} height={200} series={[{ key: 'earned', label: t('dash.delivery.earned'), tone: 'primary' }]} summary={summary} />
    </ChartCard>
  );
}

export function DeliveryEarnings({ view = 'all' }: { view?: EarningsView }) {
  const { t } = useTranslation();
  const query = useEarnings();
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: async () => (await api.get<Wallet>('/wallet')).data });
  const csv = useMutation({ mutationFn: saveCsv, onError: (e) => toast.error(errorMessage(e, t)) });
  const tab = (to: string, label: string) => <NavLink to={to} end className="chip min-h-12 flex-1 justify-center aria-[current=page]:bg-primary aria-[current=page]:text-primary-fg">{label}</NavLink>;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={t('courier.earn.title')} actions={<Button variant="secondary" loading={csv.isPending} onClick={() => csv.mutate()}><Download className="h-4 w-4" aria-hidden />{t('courier.earn.csv')}</Button>} />
      <nav aria-label={t('courier.earn.title')} className="flex gap-2">
        {tab('/delivery/earnings', t('courier.earn.all'))}{tab('/delivery/earnings/pending', t('courier.earn.pendingTab'))}{tab('/delivery/earnings/paid', t('courier.earn.paidTab'))}
      </nav>
      <QueryState query={query} loading={<Loading rows={3} className="h-28" />}>
        {(e) => (
          <div className="space-y-4">
            {view !== 'paid' && <div className="grid grid-cols-2 gap-3"><Tile label={t('courier.earn.pending')} value={e.pending} strong /><Tile label={t('courier.earn.held')} value={e.held} /></div>}
            {view !== 'pending' && <div className="grid grid-cols-2 gap-3"><Tile label={t('courier.earn.paid')} value={e.paid} /><Tile label={t('courier.earn.earned')} value={e.earned} /></div>}
            {view === 'all' && (
              <>
                <p className="text-sm text-muted-fg">{t('courier.earn.rating', { rating: rating(e.rating), n: num(e.completed_count) })}</p>
                <Weekly summary={t('dash.delivery.earningsSummary', { earned: taka(e.earned), paid: taka(e.paid), pending: taka(e.pending) })} />
                <section aria-labelledby="jobs-h" className="space-y-2">
                  <h2 id="jobs-h" className="font-semibold">{t('courier.earn.jobs')}</h2>
                  {e.jobs.length ? (
                    <ul className="card divide-y divide-border">
                      {e.jobs.map((j) => (
                        <li key={j.order_id} className="flex items-center justify-between gap-3 p-4">
                          <span className="min-w-0"><LinkButton variant="ghost" size="sm" className="!px-0 font-mono" to={`/delivery/jobs/${j.order_id}`}>{j.order_no}</LinkButton><span className="block text-xs text-muted-fg">{j.completed_at && `${dateFmt(j.completed_at)} · `}{t('courier.earn.line', { fee: taka(j.fee), cut: taka(j.platform_cut) })}</span></span>
                          <b className="shrink-0 text-lg tabular-nums">{taka(j.net)}</b>
                        </li>
                      ))}
                    </ul>
                  ) : <EmptyState icon={<WalletIcon className="h-7 w-7" />} title={t('courier.earn.noJobs')} hint={t('courier.earn.noJobsHint')} action={<LinkButton to="/delivery/requests" size="lg">{t('nav.requests')}</LinkButton>} />}
                </section>
              </>
            )}
            {view === 'pending' && wallet.data && <p className="text-sm text-muted-fg">{t('courier.earn.how', { min: taka(wallet.data.payout_minimum) })}</p>}
            {view === 'paid' && (e.payouts.length ? (
              <ul className="card divide-y divide-border">
                {e.payouts.map((p) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-4"><span className="min-w-0 break-all font-mono text-sm">{t(`pay.${p.method}`)} · {p.trx_id}<span className="block text-xs text-muted-fg">{dateFmt(p.paid_at)}</span>{p.status === 'failed' && <span className="block pt-1"><Badge tone="danger">{t('wallet.payoutFailed')}</Badge></span>}</span><b className="text-lg tabular-nums">{taka(p.amount)}</b></li>)}
              </ul>
            ) : <EmptyState icon={<WalletIcon className="h-7 w-7" />} title={t('courier.earn.noPayouts')} hint={t('courier.earn.noPayoutsHint')} />)}
          </div>
        )}
      </QueryState>
      {view !== 'paid' && <QueryState query={wallet} loading={<Loading rows={1} className="h-28" />} compact>{(w) => <PayoutAccount wallet={w} />}</QueryState>}
    </div>
  );
}

export const DeliveryPendingPayouts = () => <DeliveryEarnings view="pending" />;
export const DeliveryPaidPayouts = () => <DeliveryEarnings view="paid" />;
