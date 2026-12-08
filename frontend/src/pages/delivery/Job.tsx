/** One delivery: where it is, the one thing to do next (a big button that works without signal), and what it earns. */
import '@/i18n/courier';
import { useQuery } from '@tanstack/react-query';
import { MapPin, MessageSquare } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { Alert, Button, Field, Input, LinkButton, Loading, Modal, OrderStatusBadge, PageHeader, QueryState, Stepper, Textarea } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { num, taka } from '@/i18n';
import { api, errorMessage, type Order } from '@/lib/api';
import { STATUS_RANK, STEP_RANK, type CourierStep } from '@/lib/courierQueue';
import { Timeline } from '@/pages/user/OrderPages';
import { DeliveryRoute } from './Route';
import { useCourierQueue } from './useCourierQueue';

const STEPS = ['assigned', 'pickedUp', 'onTheWay', 'delivered'] as const;
const NEXT: CourierStep[] = ['picked-up', 'out-for-delivery', 'delivered'];
const LABEL: Record<CourierStep, string> = { 'picked-up': 'order.pickedUp', 'out-for-delivery': 'order.outForDelivery', delivered: 'order.delivered' };
const UNPAID = ['awaiting_fee_payment', 'fee_verifying'];
const RUNNING = ['courier_assigned', 'picked_up_by_courier', 'out_for_delivery'];

/** Asked for on purpose: each look is recorded, and nothing of it is kept once the screen closes. */
function Address({ id }: { id: string }) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState(false);
  const query = useQuery({ queryKey: ['d-address', id], queryFn: async () => (await api.get<{ address: string }>(`/delivery/jobs/${id}/address`)).data, enabled: asked, gcTime: 0, staleTime: Infinity, retry: 1 });
  if (query.data) {
    return (
      <div className="card space-y-1 border-2 border-primary p-4">
        <h2 className="text-sm text-muted-fg">{t('courier.job.address')}</h2>
        <p className="break-words text-xl font-semibold">{query.data.address}</p>
        <p className="text-xs text-muted-fg">{t('courier.job.addressNote')}</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Button variant="secondary" size="lg" className="min-h-14 w-full" loading={query.isFetching} onClick={() => (asked ? void query.refetch() : setAsked(true))}><MapPin className="h-5 w-5" aria-hidden />{t('courier.job.showAddress')}</Button>
      {query.isError && <Alert tone="danger">{errorMessage(query.error, t)}</Alert>}
    </div>
  );
}

/** Marking delivered: the buyer's code, or why there is none. */
function Handoff({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (proof: { code?: string; reason?: string }) => void }) {
  const { t } = useTranslation();
  const [without, setWithout] = useState(false);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const ok = without ? reason.trim().length >= 3 : /^\d{4}$/.test(code);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (ok) onDone(without ? { reason: reason.trim() } : { code });
  };
  return (
    <Modal open={open} onClose={onClose} title={t('courier.handoff.title')} variant="sheet">
      <form onSubmit={submit} noValidate className="space-y-4">
        {without
          ? <Field label={t('courier.handoff.reason')} hint={t('courier.handoff.reasonHint')} error={checked && !ok ? t('courier.handoff.badReason') : undefined}><Textarea rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          : <Field label={t('courier.handoff.code')} hint={t('courier.handoff.codeHint')} error={checked && !ok ? t('courier.handoff.badCode') : undefined}><Input inputMode="numeric" autoComplete="off" maxLength={4} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="min-h-14 text-center font-mono !text-3xl tracking-[0.4em]" /></Field>}
        <Button size="lg" className="min-h-14 w-full">{t('courier.handoff.confirm')}</Button>
        <Button type="button" variant="ghost" className="min-h-12 w-full" onClick={() => { setWithout(!without); setChecked(false); }}>{t(without ? 'courier.handoff.useCode' : 'courier.handoff.noCode')}</Button>
      </form>
    </Modal>
  );
}

function Money({ o }: { o: Order }) {
  const { t } = useTranslation();
  if (!o.courier_net || !Number(o.delivery_fee)) return null;
  const cut = Number(o.delivery_fee) - Number(o.courier_net); // for show only; the ledger decides what is paid
  const row = (label: string, value: string) => <div className="flex justify-between gap-3"><span className="text-muted-fg">{label}</span><span className="tabular-nums">{value}</span></div>;
  return (
    <div className="card space-y-2 p-4">
      {row(t('courier.job.fee'), taka(o.delivery_fee))}
      {cut > 0 && row(t('courier.job.cut'), taka(cut.toFixed(2)))}
      <div className="flex justify-between gap-3 text-xl font-bold"><span>{t('courier.job.yours')}</span><span className="tabular-nums">{taka(o.courier_net)}</span></div>
      <p className="text-xs text-muted-fg">{t('courier.job.paidWhen')}</p>
    </div>
  );
}

export function DeliveryJob() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const query = useQuery({ queryKey: ['order', id], queryFn: async () => (await api.get<Order>(`/orders/${id}`)).data, refetchInterval: 10000 });
  const queue = useCourierQueue();
  const [asking, setAsking] = useState<CourierStep | null>(null);
  const o = query.data;
  // without signal the last answer stays on screen; only a job never loaded has nothing to show
  if (!o) return <QueryState query={query} loading={<Loading rows={3} className="h-32" />}>{() => null}</QueryState>;

  const waiting = queue.pending.filter((x) => x.orderId === o.id);
  const conflict = queue.conflicts.find((c) => c.orderId === o.id);
  const rank = Math.max(STATUS_RANK[o.status] ?? -1, ...waiting.map((x) => STEP_RANK[x.step]));
  const next = RUNNING.includes(o.status) ? NEXT[rank] : undefined;
  const unpaid = UNPAID.includes(o.status);
  const send = (step: CourierStep, proof?: { code?: string; reason?: string }) => { queue.tap(o.id, step, proof); setAsking(null); };
  const sheet = asking === 'out-for-delivery' ? 'Out' : 'Pickup';

  return (
    <div className={`mx-auto max-w-3xl space-y-4 ${next ? 'max-lg:pb-28' : ''}`}>
      <PageHeader title={o.order_no} actions={<OrderStatusBadge status={o.status} />} />
      {conflict && <Alert tone="danger" action={<Button size="sm" variant="secondary" onClick={() => queue.dismiss(o.id)}>{t('courier.conflict.dismiss')}</Button>}>{t(conflict.code === 'order_changed' ? 'courier.conflict.order_changed' : `errors.${conflict.code}`)}</Alert>}
      {!!waiting.length && <div role="status"><Alert tone="primary">{t(navigator.onLine ? 'courier.sync.sending' : 'courier.sync.waiting')}</Alert></div>}
      {unpaid && <Alert tone="warn">{t('courier.job.waitFee')}</Alert>}
      {rank >= 0 && <div className="card p-4"><Stepper steps={STEPS.map((s) => t(`dash.delivery.step.${s}`))} current={rank} /></div>}

      {RUNNING.includes(o.status) && <Address id={o.id} />}
      <div className="card space-y-4 p-4">
        <ul className="space-y-1">{o.items.map((i, k) => <li key={k} className="break-words text-lg font-semibold">{i.title_snapshot} × {num(i.quantity)}</li>)}</ul>
        <DeliveryRoute pickup={o.pickup_area_id} drop={o.drop_area_id} />
        {o.status === 'courier_assigned' && <p className="text-sm text-muted-fg">{t('courier.job.pickupAsk')}</p>}
        {o.buyer_note && <p className="break-words rounded-ui-md bg-muted p-3"><span className="block text-xs text-muted-fg">{t('courier.job.note')}</span>{o.buyer_note}</p>}
      </div>
      {!unpaid && <LinkButton to={`/app/messages?context=${o.id}`} variant="secondary" size="lg" className="min-h-14 w-full"><MessageSquare className="h-5 w-5" aria-hidden />{t('courier.job.chat')}</LinkButton>}
      <Money o={o} />
      <div className="card p-4"><h2 className="mb-4 font-semibold">{t('order.timeline')}</h2><Timeline o={o} /></div>

      {next && (
        <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[4.5rem] max-lg:z-30 max-lg:border-t max-lg:border-border max-lg:bg-card max-lg:p-3">
          <Button size="lg" className="min-h-14 w-full text-lg" onClick={() => setAsking(next)}>{t(LABEL[next])}</Button>
        </div>
      )}
      <ConfirmDialog open={asking === 'picked-up' || asking === 'out-for-delivery'} onClose={() => setAsking(null)}
        title={t(`courier.job.confirm${sheet}`)} body={t(`courier.job.confirm${sheet}Body`)} confirmLabel={t('courier.job.yes')}
        onConfirm={() => { if (asking) send(asking); }} />
      {asking === 'delivered' && <Handoff open onClose={() => setAsking(null)} onDone={(proof) => send('delivered', proof)} />}
    </div>
  );
}
