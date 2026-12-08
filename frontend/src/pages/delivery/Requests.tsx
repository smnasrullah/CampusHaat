/** Open requests in my areas, the offer form, and why the list is empty when it is. */
import '@/i18n/courier';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, PowerOff, Truck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, EmptyState, Field, Input, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { num, taka } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { useLocalName } from '@/lib/hooks';
import { toast } from '@/lib/toast';
import { rulesPending, STATE_TONE, useAvailability, useCourier, useRequests, useWithdraw, type CourierMe, type OpenRequest } from './common';
import { DeliveryRoute } from './Route';

const FEE = /^\d{1,8}(\.\d{1,2})?$/;

/** One-tap amounts plus a field for anything else. */
function Quick({ label, value, onChange, options, format, error }: { label: string; value: string; onChange: (v: string) => void; options: number[]; format: (n: number) => string; error?: string }) {
  return (
    <div className="space-y-2">
      <Field label={label} error={error}><Input inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.trim())} className="min-h-12 !text-xl font-semibold" /></Field>
      <div className="grid grid-cols-4 gap-2" role="group" aria-label={label}>
        {options.map((n) => <button type="button" key={n} className="chip min-h-12 justify-center !px-1 text-base font-semibold" aria-pressed={value === String(n)} onClick={() => onChange(String(n))}>{format(n)}</button>)}
      </div>
    </div>
  );
}

function OfferForm({ order, onClose }: { order: OpenRequest; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const old = order.my_offer?.state === 'sent' ? order.my_offer : null;
  const [fee, setFee] = useState(old ? String(Number(old.fee)) : '');
  const [eta, setEta] = useState(old ? String(old.eta_minutes) : '');
  const [note, setNote] = useState(old?.note ?? '');
  const [checked, setChecked] = useState(false);
  const feeOk = FEE.test(fee) && Number(fee) > 0;
  const etaOk = /^\d{1,5}$/.test(eta) && Number(eta) >= 1 && Number(eta) <= 10080;
  const send = useMutation({
    mutationFn: async () => api.post(`/delivery/requests/${order.id}/offer`, { fee, eta_minutes: Number(eta), note: note.trim() || null }),
    onSuccess: () => { toast.success(t('delivery.offerSent')); onClose(); },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['d-requests'] }); void qc.invalidateQueries({ queryKey: ['d-offers'] }); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setChecked(true); if (feeOk && etaOk) send.mutate(); };
  return (
    <form onSubmit={submit} noValidate className="space-y-4 border-t border-border pt-4">
      <Quick label={t('courier.offer.fee')} value={fee} onChange={setFee} options={[40, 60, 80, 100]} format={taka} error={checked && !feeOk ? t('courier.offer.badFee') : undefined} />
      <Quick label={t('courier.offer.eta')} value={eta} onChange={setEta} options={[30, 45, 60, 90]} format={(n) => num(n)} error={checked && !etaOk ? t('courier.offer.badEta') : undefined} />
      <Field label={t('delivery.note')}><Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="min-h-12" /></Field>
      {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
      <div className="flex gap-2">
        <Button type="button" variant="ghost" size="lg" onClick={onClose}>{t('common.cancel')}</Button>
        <Button size="lg" className="flex-1" loading={send.isPending}>{t('delivery.sendOffer')}</Button>
      </div>
    </form>
  );
}

export function RequestCard({ o, blocked }: { o: OpenRequest; blocked: boolean }) {
  const { t } = useTranslation();
  const local = useLocalName();
  const [open, setOpen] = useState(false);
  const withdraw = useWithdraw();
  const mine = o.my_offer && o.my_offer.state !== 'withdrawn' ? o.my_offer : null;
  return (
    <li className="card space-y-4 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold">{o.items.map((i) => (i.quantity > 1 ? `${i.title_snapshot} × ${num(i.quantity)}` : i.title_snapshot)).join(', ')}</h2>
          {!!o.categories.length && <p className="mt-1 flex flex-wrap gap-1">{o.categories.map((c) => <Badge key={c.name_en}>{local(c)}</Badge>)}</p>}
        </div>
        <span className="shrink-0 text-right"><span className="block text-xs text-muted-fg">{t('delivery.itemValue')}</span><b className="tabular-nums">{taka(o.items_total)}</b></span>
      </div>
      <DeliveryRoute pickup={o.pickup_area_id} drop={o.drop_area_id} />
      {o.fee_hint && <p className="text-sm text-muted-fg">{t('courier.hint', { low: taka(o.fee_hint.low), high: taka(o.fee_hint.high) })}</p>}
      {mine && !open && (
        <div className="space-y-3 rounded-ui-md bg-muted p-3">
          <p className="flex flex-wrap items-center gap-2"><Badge tone={STATE_TONE[mine.state]}>{t(`courier.state.${mine.state}`)}</Badge><b className="tabular-nums">{t('courier.offer.line', { fee: taka(mine.fee), eta: num(mine.eta_minutes) })}</b></p>
          {mine.state === 'sent' && (
            <div className="flex gap-2">
              <Button variant="secondary" size="lg" className="flex-1" disabled={blocked} onClick={() => setOpen(true)}>{t('courier.offer.change')}</Button>
              <Button variant="ghost" size="lg" loading={withdraw.isPending} onClick={() => withdraw.mutate(mine.id)}>{t('courier.offer.withdraw')}</Button>
            </div>
          )}
        </div>
      )}
      {open ? <OfferForm order={o} onClose={() => setOpen(false)} /> : !mine && <Button size="lg" className="w-full" disabled={blocked} onClick={() => setOpen(true)}>{t('delivery.makeOffer')}</Button>}
    </li>
  );
}

/** Switched off, or on but outside the hours: said plainly, with the way back. */
export function OffDuty({ me }: { me: CourierMe }) {
  const { t } = useTranslation();
  const toggle = useAvailability();
  return me.available
    ? <EmptyState icon={<Clock className="h-7 w-7" />} title={t('courier.off.hours')} hint={t('courier.off.hoursHint', { start: me.work_start ?? '', end: me.work_end ?? '' })} action={<LinkButton to="/delivery/availability" variant="secondary" size="lg">{t('courier.off.editHours')}</LinkButton>} />
    : <EmptyState icon={<PowerOff className="h-7 w-7" />} title={t('courier.off.title')} hint={t('courier.off.hint')} action={<Button size="lg" loading={toggle.isPending} onClick={() => toggle.mutate(true)}>{t('courier.off.on')}</Button>} />;
}

export function DeliveryRequests() {
  const { t } = useTranslation();
  const me = useCourier();
  const query = useRequests();
  const blocked = rulesPending(me.data);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title={t('delivery.requests')} />
      {blocked && <Alert tone="warn" action={<LinkButton to="/delivery/rules">{t('delivery.readRules')}</LinkButton>}>{t('courier.rulesBlock')}</Alert>}
      {me.data && !me.data.on_duty ? <OffDuty me={me.data} /> : (
        <QueryState query={query} loading={<Loading rows={2} grid="grid gap-4 md:grid-cols-2" className="h-56" />}
          empty={<EmptyState icon={<Truck className="h-7 w-7" />} title={t('delivery.noRequests')} hint={t('delivery.noRequestsHint')} action={<Button variant="secondary" size="lg" loading={query.isFetching} onClick={() => void query.refetch()}>{t('common.refresh')}</Button>} />}>
          {(data) => <ul className="grid items-start gap-4 md:grid-cols-2">{data.map((o) => <RequestCard key={o.id} o={o} blocked={blocked} />)}</ul>}
        </QueryState>
      )}
    </div>
  );
}
