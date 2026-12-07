import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { CheckCircle2, Circle, ClipboardList, Star, Truck, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Chart } from '@/components/dash/Chart';
import { ChartCard } from '@/components/dash/ChartCard';
import { KpiCard } from '@/components/dash/KpiCard';
import { Alert, Button, EmptyState, ErrorState, Field, Input, LinkButton, Loading, PageHeader, QueryState, Stepper } from '@/components/ui';
import { num, rating, taka } from '@/i18n';
import { api, errorMessage, type CourierRequest, type Order } from '@/lib/api';
import { dayLabel } from '@/lib/chartFormat';
import { useCourierDashboard } from '@/lib/dashboards';
import { useDistricts, useLocalName } from '@/lib/hooks';
import { toast } from '@/lib/toast';
import { OrdersList } from '@/pages/user/OrderPages';
import { WalletPage } from '@/pages/user/WalletPage';

interface CourierMe { available: boolean; rating: number; completed_count: number; rules_version_ack: number; rules_version_current: number }

const useCourier = () => useQuery({ queryKey: ['courier-me'], queryFn: async () => (await api.get<CourierMe>('/delivery/me')).data });
const useRequests = () => useQuery({ queryKey: ['d-requests'], queryFn: async () => (await api.get<CourierRequest[]>('/delivery/requests')).data, refetchInterval: 15000 });

/** On / off for new requests: the biggest control on the screen, reachable with a thumb. */
function Availability({ me }: { me: CourierMe }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: async (v: boolean) => api.post('/delivery/availability', null, { params: { available: v } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['courier-me'] }),
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const on = toggle.isPending ? toggle.variables : me.available;
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => toggle.mutate(!on)}
      className={clsx('flex min-h-20 w-full items-center justify-between gap-4 rounded-[var(--radius)] border-2 px-5 text-left', on ? 'border-success bg-success text-success-fg' : 'border-field-border bg-card')}>
      <span><span className="block text-xl font-bold">{t(on ? 'delivery.available' : 'delivery.unavailable')}</span><span className="text-sm">{t(on ? 'delivery.availableHint' : 'delivery.unavailableHint')}</span></span>
      <span className={clsx('flex h-9 w-16 shrink-0 items-center rounded-full border-2 p-1', on ? 'justify-end border-success-fg' : 'justify-start border-field-border')} aria-hidden><span className={clsx('h-6 w-6 rounded-full', on ? 'bg-success-fg' : 'bg-field-border')} /></span>
    </button>
  );
}

const JOB_STEPS = ['assigned', 'pickedUp', 'onTheWay', 'delivered'] as const;
const JOB_STEP: Record<string, number> = { courier_assigned: 0, picked_up_by_courier: 1, out_for_delivery: 2, delivered: 3 };

/** One line of the account tracker: done, waiting, or a link to do it. */
function Track({ done, label, hint, to }: { done: boolean; label: string; hint: string; to?: string }) {
  const body = (
    <>
      {done ? <CheckCircle2 className="h-6 w-6 shrink-0 text-success" aria-hidden /> : <Circle className="h-6 w-6 shrink-0 text-warn" aria-hidden />}
      <span className="min-w-0 flex-1"><span className="block font-semibold">{label}</span><span className="block text-sm text-muted-fg">{hint}</span></span>
    </>
  );
  const cls = 'flex min-h-14 items-center gap-3 rounded-ui-md px-1';
  return to && !done ? <Link to={to} className={clsx(cls, 'hover:bg-muted')}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function DeliveryHome() {
  const { t } = useTranslation();
  const me = useCourier();
  const reqs = useRequests();
  const dash = useCourierDashboard();
  const jobs = useQuery({ queryKey: ['d-jobs'], queryFn: async () => (await api.get<Order[]>('/delivery/my-jobs')).data });
  const m = me.data, d = dash.data;
  const active = jobs.data?.filter((o) => !['completed', 'cancelled', 'refunded'].includes(o.status)).length;
  const weeks = (d?.earnings_by_week ?? []).map((w) => ({ week: w.week, earned: Number(w.value) }));
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title={t('delivery.console')} />
      <QueryState query={me} loading={<Loading rows={1} className="h-20" />}>{(data) => <Availability me={data} />}</QueryState>
      {m && m.rules_version_current > m.rules_version_ack && <Alert tone="warn" action={<LinkButton to="/delivery/rules">{t('delivery.readRules')}</LinkButton>}>{t('delivery.rulesPending')}</Alert>}
      {(reqs.isError || jobs.isError || dash.isError) && <ErrorState error={reqs.error ?? jobs.error ?? dash.error} onRetry={() => { void reqs.refetch(); void jobs.refetch(); void dash.refetch(); }} />}

      {d?.active_job && (
        <section aria-labelledby="job-h" className="card space-y-4 border-2 border-primary p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="job-h" className="text-lg font-bold">{t('dash.delivery.activeJob')}</h2><span className="font-mono text-sm text-muted-fg">{d.active_job.order_no}</span></div>
          <Stepper steps={JOB_STEPS.map((s) => t(`dash.delivery.step.${s}`))} current={JOB_STEP[d.active_job.status] ?? 0} />
          <LinkButton to={`/delivery/jobs/${d.active_job.id}`} size="lg" className="w-full">{t('dash.delivery.openJob')}</LinkButton>
        </section>
      )}

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li><KpiCard className="h-full" icon={Truck} label={t('delivery.requests')} value={reqs.data?.length} to="/delivery/requests" tone={reqs.data?.length ? 'warn' : 'default'} /></li>
        <li><KpiCard className="h-full" icon={ClipboardList} label={t('delivery.activeJobs')} value={active} to="/delivery/jobs" /></li>
        <li><KpiCard className="h-full" icon={Wallet} label={t('dash.delivery.pending')} value={d ? taka(d.pending) : undefined} hint={d ? t('dash.delivery.paid', { v: taka(d.paid) }) : undefined} to="/delivery/earnings" /></li>
        <li><KpiCard className="h-full" icon={Star} label={t('dash.delivery.rating')} value={d ? rating(d.rating) : undefined} hint={d ? t('order.deliveries', { n: num(d.completed_count) }) : undefined} /></li>
      </ul>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard title={t('dash.delivery.earnings')} sub={t('dash.delivery.earningsSub')} empty={!d || Number(d.earned) === 0} emptyIcon={Wallet} emptyTitle={t('dash.delivery.earningsEmpty')} emptyHint={t('dash.delivery.earningsEmptyHint')}>
          <Chart kind="bar" data={weeks} xKey="week" xFormat={dayLabel} format={taka} height={220} series={[{ key: 'earned', label: t('dash.delivery.earned'), tone: 'primary' }]}
            summary={t('dash.delivery.earningsSummary', { earned: taka(d?.earned ?? 0), paid: taka(d?.paid ?? 0), pending: taka(d?.pending ?? 0) })} />
        </ChartCard>
        <section aria-labelledby="acct-h" className="card p-4">
          <h2 id="acct-h" className="mb-2 text-base font-semibold">{t('dash.delivery.account')}</h2>
          {d ? (
            <div className="divide-y divide-border">
              <Track done={d.steps.identity === 'approved'} label={t('dash.delivery.trackNid')} hint={t(`dash.delivery.nid.${d.steps.identity}`)} />
              <Track done={d.steps.approval === 'approved'} label={t('dash.delivery.trackApproval')} hint={t(`dash.delivery.approval.${d.steps.approval}`)} />
              <Track done={d.rules_acknowledged} label={t('dash.delivery.trackRules')} hint={t(d.rules_acknowledged ? 'dash.delivery.rulesDone' : 'dash.delivery.rulesTodo')} to="/delivery/rules" />
            </div>
          ) : <Loading rows={3} className="h-12" />}
        </section>
      </div>

      {!!reqs.data?.length && (
        <section aria-labelledby="near-h" className="space-y-3">
          <div className="flex items-center justify-between gap-2"><h2 id="near-h" className="text-base font-semibold">{t('dash.delivery.nearby')}</h2><Link to="/delivery/requests" className="text-sm font-medium text-primary underline-offset-4 hover:underline">{t('dash.viewAll')}</Link></div>
          <ul className="grid gap-3 md:grid-cols-2">{reqs.data.slice(0, 2).map((o) => <RequestCard key={o.id} o={o} />)}</ul>
        </section>
      )}
    </div>
  );
}

/** One-tap amounts plus a field for anything else. */
function Quick({ label, value, onChange, options, format }: { label: string; value: string; onChange: (v: string) => void; options: number[]; format: (n: number) => string }) {
  return (
    <div className="space-y-2">
      <Field label={label}><Input type="number" inputMode="numeric" min={1} value={value} onChange={(e) => onChange(e.target.value)} className="!text-xl font-semibold" /></Field>
      <div className="grid grid-cols-4 gap-2" role="group" aria-label={label}>
        {options.map((n) => <button type="button" key={n} className="chip min-h-12 justify-center !px-1 text-base font-semibold" aria-pressed={value === String(n)} onClick={() => onChange(String(n))}>{format(n)}</button>)}
      </div>
    </div>
  );
}

function RequestCard({ o }: { o: CourierRequest }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const districts = useDistricts().data ?? [];
  const local = useLocalName();
  const area = (id: string | null) => local(districts.find((d) => d.id === id)) || '—';
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fee: '', eta_minutes: '', note: '' });
  const send = useMutation({
    mutationFn: async () => api.post(`/delivery/requests/${o.id}/offer`, { fee: f.fee, eta_minutes: Number(f.eta_minutes), note: f.note || null }),
    onSuccess: () => { toast.success(t('delivery.offerSent')); setOpen(false); qc.invalidateQueries({ queryKey: ['d-requests'] }); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (f.fee && f.eta_minutes) send.mutate(); };
  return (
    <li className="card space-y-4 p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 break-words text-lg font-semibold">{o.items.map((i) => i.title_snapshot).join(', ')}</h2>
        <span className="shrink-0 text-right"><span className="block text-xs text-muted-fg">{t('delivery.itemValue')}</span><b className="tabular-nums">{taka(o.items_total)}</b></span>
      </div>
      {/* the route, top to bottom: no map needed */}
      <ol className="relative space-y-3 border-l-2 border-dashed border-field-border pl-5">
        <li className="relative"><span className="absolute -left-[1.7rem] top-1.5 h-3 w-3 rounded-full border-2 border-primary bg-card" aria-hidden /><span className="block text-xs text-muted-fg">{t('delivery.pickupFrom')}</span><b className="text-lg">{area(o.pickup_area_id)}</b></li>
        <li className="relative"><span className="absolute -left-[1.7rem] top-1.5 h-3 w-3 rounded-full bg-primary" aria-hidden /><span className="block text-xs text-muted-fg">{t('delivery.dropTo')}</span><b className="text-lg">{area(o.drop_area_id)}</b></li>
      </ol>
      {!open ? <Button size="lg" className="w-full" onClick={() => setOpen(true)}>{t('delivery.makeOffer')}</Button> : (
        <form onSubmit={submit} className="space-y-4 border-t border-border pt-4">
          <Quick label={t('delivery.yourFee')} value={f.fee} onChange={(fee) => setF({ ...f, fee })} options={[40, 60, 80, 100]} format={taka} />
          <Quick label={t('delivery.yourEta')} value={f.eta_minutes} onChange={(eta_minutes) => setF({ ...f, eta_minutes })} options={[30, 45, 60, 90]} format={(n) => num(n)} />
          <Field label={t('delivery.note')}><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="lg" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button size="lg" className="flex-1" disabled={!f.fee || !f.eta_minutes} loading={send.isPending}>{t('delivery.sendOffer')}</Button>
          </div>
        </form>
      )}
    </li>
  );
}

export function DeliveryRequests() {
  const { t } = useTranslation();
  const query = useRequests();
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={t('delivery.requests')} />
      <QueryState query={query} loading={<Loading rows={2} grid="grid gap-4 md:grid-cols-2" className="h-56" />}
        empty={<EmptyState icon={<Truck className="h-7 w-7" />} title={t('delivery.noRequests')} hint={t('delivery.noRequestsHint')} action={<Button variant="secondary" size="lg" loading={query.isFetching} onClick={() => void query.refetch()}>{t('common.refresh')}</Button>} />}>
        {(data) => <ul className="grid items-start gap-4 md:grid-cols-2">{data.map((o) => <RequestCard key={o.id} o={o} />)}</ul>}
      </QueryState>
    </div>
  );
}

export const DeliveryJobs = () => <OrdersList as="courier" basePath="/delivery/jobs" allow={['courier']} />;

export const DeliveryEarnings = () => <WalletPage />;

export function DeliveryRules() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const bn = i18n.language === 'bn';
  const rules = useQuery({ queryKey: ['d-rules'], queryFn: async () => (await api.get<{ version: number; title_en: string; title_bn: string; body_en: string; body_bn: string } | null>('/delivery/rules')).data });
  const me = useCourier();
  const ack = useMutation({ mutationFn: async () => api.post('/delivery/rules/ack'), onSuccess: () => qc.invalidateQueries({ queryKey: ['courier-me'] }), onError: (e) => toast.error(errorMessage(e, t)) });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t('delivery.rulesTitle')} />
      <QueryState query={rules} loading={<Loading rows={1} className="h-56" />} isEmpty={(r) => !r} empty={<EmptyState title={t('delivery.noRules')} action={<LinkButton to="/delivery" variant="secondary">{t('nav.dashboard')}</LinkButton>} />}>
        {(r) => r && (
          <div className="card space-y-4 p-5">
            <h2 className="text-xl font-bold">{bn ? r.title_bn : r.title_en}</h2>
            <p className="text-sm text-muted-fg">{t('delivery.rulesVersion', { n: num(r.version) })}</p>
            <p className="max-w-prose whitespace-pre-line leading-relaxed">{bn ? r.body_bn : r.body_en}</p>
            {me.data && me.data.rules_version_ack >= r.version ? <Alert tone="success">{t('delivery.rulesAccepted')}</Alert> : <Button size="lg" className="w-full" loading={ack.isPending} onClick={() => ack.mutate()}>{t('delivery.ack')}</Button>}
          </div>
        )}
      </QueryState>
    </div>
  );
}
