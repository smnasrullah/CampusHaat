import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { ClipboardList, Star, Truck, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Alert, Button, EmptyState, ErrorState, Field, Input, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { num, rating, taka } from '@/i18n';
import { api, errorMessage, type CourierRequest, type Order } from '@/lib/api';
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

export function DeliveryHome() {
  const { t } = useTranslation();
  const me = useCourier();
  const reqs = useRequests();
  const jobs = useQuery({ queryKey: ['d-jobs'], queryFn: async () => (await api.get<Order[]>('/delivery/my-jobs')).data });
  const m = me.data;
  const active = jobs.data?.filter((o) => !['completed', 'cancelled', 'refunded'].includes(o.status)).length;
  const count = (n: number | undefined) => (n === undefined ? '—' : num(n));
  const tile = 'card card-hover flex min-h-24 items-center gap-4 p-4';
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={t('delivery.console')} />
      <QueryState query={me} loading={<Loading rows={1} className="h-20" />}>{(data) => <Availability me={data} />}</QueryState>
      {m && m.rules_version_current > m.rules_version_ack && <Alert tone="warn" action={<LinkButton to="/delivery/rules">{t('delivery.readRules')}</LinkButton>}>{t('delivery.rulesPending')}</Alert>}
      {(reqs.isError || jobs.isError) && <ErrorState error={reqs.error ?? jobs.error} onRetry={() => { void reqs.refetch(); void jobs.refetch(); }} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Link to="/delivery/requests" className={tile}><Truck className="h-8 w-8 shrink-0 text-primary" aria-hidden /><span><b className="block text-4xl tabular-nums">{count(reqs.data?.length)}</b><span className="text-sm text-muted-fg">{t('delivery.requests')}</span></span></Link>
        <Link to="/delivery/jobs" className={tile}><ClipboardList className="h-8 w-8 shrink-0 text-primary" aria-hidden /><span><b className="block text-4xl tabular-nums">{count(active)}</b><span className="text-sm text-muted-fg">{t('delivery.activeJobs')}</span></span></Link>
        <Link to="/delivery/earnings" className={tile}><Wallet className="h-8 w-8 shrink-0 text-primary" aria-hidden /><span className="text-lg font-semibold">{t('nav.earnings')}</span></Link>
        {m && <p className="card flex min-h-24 items-center gap-4 p-4"><Star className="h-8 w-8 shrink-0 fill-rating text-rating" aria-hidden /><span><b className="block text-3xl tabular-nums">{rating(m.rating)}</b><span className="text-sm text-muted-fg">{t('order.deliveries', { n: num(m.completed_count) })}</span></span></p>}
      </div>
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
