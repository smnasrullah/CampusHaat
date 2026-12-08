/** The shop's counter: every open order in the column of what it waits for, with the one next step on it. */
import '@/i18n/shop';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { AlarmClock, Clock, MessageSquare, Printer, Store } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { HandoffSheet, type Proof } from '@/components/HandoffSheet';
import { RejectDialog } from '@/components/RejectDialog';
import { Badge, Button, EmptyState, IconButton, LinkButton, Loading, OrderStatusBadge, PageHeader, QueryState } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { acceptTimer } from '@/lib/sla';
import { toast } from '@/lib/toast';
import { PrintSheet, type Sheet } from './Print';
import type { ShopOrder, ShopQueueData } from './types';

export type Stage = 'new' | 'preparing' | 'ready' | 'delivery';
const STAGES: Stage[] = ['new', 'preparing', 'ready', 'delivery'];
const IN: Record<Stage, string[]> = {
  new: ['placed'],
  preparing: ['seller_accepted'],
  ready: ['ready_for_pickup'],
  delivery: ['awaiting_courier_selection', 'awaiting_fee_payment', 'fee_verifying', 'courier_assigned', 'picked_up_by_courier', 'out_for_delivery', 'delivered', 'disputed'],
};

type Ask = { kind: 'accept' | 'ready' | 'reject' | 'handover'; order: ShopOrder };

export function StageTabs({ current }: { current: Stage | 'all' | 'history' }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('shop.q.stages')} className="scroll-fade -mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {(['all', ...STAGES, 'history'] as const).map((s) => (
        <Link key={s} to={s === 'all' ? '/shop/orders' : `/shop/orders/${s === 'new' ? 'incoming' : s}`} aria-current={s === current ? 'page' : undefined}
          className={clsx('chip shrink-0', s === current && 'border-primary bg-primary text-primary-fg')}>{t(`shop.q.stage.${s}`)}</Link>
      ))}
    </nav>
  );
}

/** Ticks every half minute so a waiting order turns late without a reload. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(id); }, []);
  return now;
}

function Card({ o, allowed, now, ask, print }: { o: ShopOrder; allowed: number; now: number; ask: (a: Ask['kind']) => void; print: () => void }) {
  const { t } = useTranslation();
  const timer = o.status === 'placed' ? acceptTimer(o.created_at, allowed, now) : null;
  return (
    <li className={clsx('card space-y-2 p-3', timer?.level === 'late' && 'border-2 border-danger', timer?.level === 'soon' && 'border-2 border-warn')}>
      {timer && (
        <p className={clsx('flex items-center gap-1.5 text-sm font-bold', timer.level === 'late' ? 'text-danger' : timer.level === 'soon' ? 'text-warn' : 'text-muted-fg')}>
          {timer.level === 'late' ? <AlarmClock className="h-4 w-4" aria-hidden /> : <Clock className="h-4 w-4" aria-hidden />}
          {t(timer.level === 'late' ? 'shop.q.late' : 'shop.q.left', { n: num(timer.minutes) })}
        </p>
      )}
      <Link to={`/shop/orders/${o.id}`} className="block space-y-1 rounded-md">
        <span className="flex items-center justify-between gap-2"><span className="font-mono text-xs text-muted-fg">{o.order_no}</span><b className="tabular-nums">{taka(o.items_total)}</b></span>
        <span className="block break-words text-sm font-semibold">{o.items.map((i) => `${i.title_snapshot} × ${num(i.quantity)}`).join(', ')}</span>
        <span className="block text-xs text-muted-fg">{t('shop.q.for', { name: o.buyer_first_name })} · {dateFmt(o.created_at)}</span>
      </Link>
      {IN.delivery.includes(o.status) && <OrderStatusBadge status={o.status} />}
      <div className="flex flex-wrap items-center gap-2">
        {o.status === 'placed' && <><Button size="sm" className="flex-1" onClick={() => ask('accept')}>{t('shop.q.accept')}</Button><Button size="sm" variant="ghost" onClick={() => ask('reject')}>{t('shop.q.reject')}</Button></>}
        {o.status === 'seller_accepted' && <Button size="sm" className="flex-1" onClick={() => ask('ready')}>{t('shop.q.ready')}</Button>}
        {o.status === 'ready_for_pickup' && <Button size="sm" className="flex-1" onClick={() => ask('handover')}>{t('shop.q.handover')}</Button>}
        <span className="ml-auto flex gap-1">
          <LinkButton to={`/app/messages?context=${o.id}`} size="sm" variant="ghost" aria-label={t('shop.q.chat', { no: o.order_no })}><MessageSquare className="h-4 w-4" aria-hidden /></LinkButton>
          <IconButton label={t('shop.q.slip', { no: o.order_no })} icon={Printer} onClick={print} />
        </span>
      </div>
    </li>
  );
}

export function ShopQueue({ stage }: { stage?: Stage }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const now = useNow();
  const [asking, setAsking] = useState<Ask | null>(null);
  const [paper, setPaper] = useState<{ sheet: Sheet | null; at: number }>({ sheet: null, at: 0 });
  const print = (sheet: Sheet) => setPaper((p) => ({ sheet, at: p.at + 1 }));
  const query = useQuery({ queryKey: ['shop', 'queue'], queryFn: async () => (await api.get<ShopQueueData>('/shop/queue')).data, refetchInterval: 15_000 });
  const act = useMutation({
    mutationFn: async ({ id, action, body }: { id: string; action: string; body?: object }) => api.post(`/orders/${id}/${action}`, body),
    onSuccess: () => { setAsking(null); for (const key of ['shop', 'orders', 'order', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] }); },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  const send = (action: string, body?: object) => asking && act.mutate({ id: asking.order.id, action, body });
  const hand = ({ code, reason }: Proof) => send('handover', code ? { code } : { no_code_reason: reason });
  const confirm = asking?.kind === 'accept' || asking?.kind === 'ready' ? asking.kind : null;
  const picking = query.data?.orders.filter((o) => IN.preparing.includes(o.status)) ?? [];
  const shown = stage ? [stage] : STAGES;

  return (
    <div>
      <PageHeader title={t('shop.q.title')} actions={picking.length > 0 && <Button variant="secondary" onClick={() => print({ kind: 'pick', orders: picking })}><Printer className="h-4 w-4" aria-hidden />{t('shop.q.pickList')}</Button>} />
      <StageTabs current={stage ?? 'all'} />
      <QueryState query={query} isEmpty={(d) => !d.orders.some((o) => shown.some((s) => IN[s].includes(o.status)))}
        loading={<Loading rows={4} grid="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" className="h-48" />}
        empty={<EmptyState icon={<Store className="h-7 w-7" />} title={t('shop.q.empty')} hint={t('shop.q.emptyHint')} action={<LinkButton to="/shop/listings">{t('nav.listings')}</LinkButton>} />}>
        {(d) => (
          <div className={clsx('grid items-start gap-3', !stage && 'sm:grid-cols-2 xl:grid-cols-4')}>
            {shown.map((s) => {
              const rows = d.orders.filter((o) => IN[s].includes(o.status));
              return (
                <section key={s} aria-labelledby={`q-${s}`} className="rounded-[var(--radius)] bg-muted/60 p-2">
                  <h2 id={`q-${s}`} className="flex items-center justify-between px-1 py-2 text-sm font-bold">{t(`shop.q.stage.${s}`)} <Badge tone={s === 'new' && rows.length ? 'warn' : 'primary'}>{num(rows.length)}</Badge></h2>
                  {rows.length
                    ? <ul className={clsx('grid gap-2', stage && 'sm:grid-cols-2 xl:grid-cols-3')}>{rows.map((o) => <Card key={o.id} o={o} allowed={d.accept_within_minutes} now={now} ask={(kind) => setAsking({ kind, order: o })} print={() => print({ kind: 'slip', order: o })} />)}</ul>
                    : <p className="px-1 pb-2 text-sm text-muted-fg">{t('shop.q.columnEmpty')}</p>}
                </section>
              );
            })}
          </div>
        )}
      </QueryState>
      <ConfirmDialog open={confirm !== null} onClose={() => setAsking(null)} busy={act.isPending}
        title={t(`shop.q.${confirm ?? 'accept'}Title`)} body={t(`shop.q.${confirm ?? 'accept'}Body`)} confirmLabel={t(`shop.q.${confirm ?? 'accept'}`)} onConfirm={() => confirm && send(confirm)} />
      {asking?.kind === 'reject' && <RejectDialog open onClose={() => setAsking(null)} onReject={(reason) => send('reject', { reason })} />}
      {asking?.kind === 'handover' && <HandoffSheet at="counter" open busy={act.isPending} onClose={() => setAsking(null)} onDone={hand} />}
      <PrintSheet sheet={paper.sheet} at={paper.at} />
    </div>
  );
}
