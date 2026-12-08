import '@/i18n/later';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, MessageSquare, Package, Star, Truck } from 'lucide-react';
import { HandoffSheet } from '@/components/HandoffSheet';
import { RejectDialog } from '@/components/RejectDialog';
import { StarsGiven } from '@/components/StarsGiven';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CopyButton } from '@/components/shared';
import { Alert, Badge, Button, EmptyState, Field, Input, LinkButton, Loading, Modal, OrderStatusBadge, PageHeader, QueryState, Select, Skeleton, Stepper, Textarea } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { api, errorMessage, idem, newIdemKey, type Offer, type Order, type OrderMoney, type Payment, type PaymentMethodInfo } from '@/lib/api';
import { dateFmt, num, rating, taka } from '@/i18n';
import { useMyReviews } from '@/lib/myReviews';
import { isClosed, matchesFilter, ORDER_FILTERS, type OrderFilter } from '@/lib/orderFilters';
import { noteText } from '@/lib/orderNotes';
import { ORDER_STEPS, orderStep } from '@/lib/orderProgress';
import { useAuth } from '@/store/auth';

type As = 'buyer' | 'seller' | 'courier';

export function OrdersList({ as: initial = 'buyer', basePath = '/app/orders', allow = ['buyer', 'seller'] }: { as?: As; basePath?: string; allow?: As[] }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [as, setAs] = useState<As>(initial);
  const [params, setParams] = useSearchParams();
  const asked = params.get('show') as OrderFilter;
  const show: OrderFilter = ORDER_FILTERS.includes(asked) ? asked : 'all';
  const filter = (f: OrderFilter) => setParams((p) => { const next = new URLSearchParams(p); if (f === 'all') next.delete('show'); else next.set('show', f); return next; }, { replace: true });
  // a student's two lists have their own addresses; a shop only switches the view
  const choose = (a: As) => (basePath === '/app/orders' && allow.includes('buyer') ? nav(a === 'seller' ? '/app/sales' : '/app/orders') : setAs(a));
  const query = useQuery({ queryKey: ['orders', as], queryFn: async () => (await api.get<Order[]>('/orders', { params: { as } })).data, refetchInterval: 20000 });
  const next = as === 'buyer' ? { to: '/browse', label: t('nav.browse') } : as === 'seller' ? { to: basePath.startsWith('/shop') ? '/shop/sell' : '/app/sell', label: t('nav.sell') } : { to: '/delivery/requests', label: t('nav.requests') };
  return (
    <div>
      <PageHeader title={t(as === 'courier' ? 'nav.myJobs' : as === 'seller' && basePath === '/app/orders' ? 'nav.salesOrders' : 'nav.orders')} />
      {allow.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('nav.orders')}>
          {allow.map((a) => <button type="button" key={a} aria-pressed={as === a} onClick={() => choose(a)} className="chip min-h-11">{t(`order.tab.${a}`)}</button>)}
        </div>
      )}
      <QueryState query={query} loading={<Loading rows={4} className="h-24" />} empty={<EmptyState icon={<Package className="h-7 w-7" />} title={t('order.empty')} action={<LinkButton to={next.to}>{next.label}</LinkButton>} />}>
        {(data) => {
          const shown = data.filter((o) => matchesFilter(o.status, show, as));
          return (
            <>
              <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('order.filter')}>
                {ORDER_FILTERS.map((f) => <button type="button" key={f} aria-pressed={show === f} onClick={() => filter(f)} className="chip min-h-11">{t(`order.filters.${f}`)} <span className="tabular-nums text-muted-fg">{num(data.filter((o) => matchesFilter(o.status, f, as)).length)}</span></button>)}
              </div>
              {!shown.length && <EmptyState icon={<Package className="h-7 w-7" />} title={t('order.noneHere')} action={<Button variant="secondary" onClick={() => filter('all')}>{t('order.showAll')}</Button>} />}
              <ul className="space-y-3">
                {shown.map((o) => (
                  <li key={o.id}>
                    <Link to={`${as === 'seller' && basePath === '/app/orders' ? '/app/sales' : basePath}/${o.id}`} className="card card-hover block space-y-3 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 break-words"><p className="font-mono text-sm text-muted-fg">{o.order_no}</p><p className="font-semibold">{o.items.map((i) => i.title_snapshot).join(', ')}</p><p className="text-xs text-muted-fg">{dateFmt(o.created_at)}</p></div>
                        <div className="flex items-center gap-4"><span className="font-bold text-primary">{taka(Number(o.items_total) + Number(o.delivery_fee))}</span><OrderStatusBadge status={o.status} /></div>
                      </div>
                      {!isClosed(o.status) && <Stepper steps={ORDER_STEPS.map((s) => t(`dash.user.step.${s}`))} current={orderStep(o.status)} />}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          );
        }}
      </QueryState>
    </div>
  );
}

export function Timeline({ o }: { o: Order }) {
  const { t } = useTranslation();
  return (
    <ol className="relative space-y-5 border-l border-border pl-6">
      {o.events.map((e, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[31px] top-1 h-4 w-4 rounded-full bg-primary ring-4 ring-card" aria-hidden />
          <p className="text-sm font-semibold">{t(`order.status.${e.to_status}`, { defaultValue: e.to_status })}</p>
          <p className="flex items-center gap-1 text-xs text-muted-fg"><Clock className="h-3 w-3" aria-hidden />{dateFmt(e.created_at)}</p>
          {noteText(e.note, t) && <p className="mt-0.5 break-words text-xs text-muted-fg">{noteText(e.note, t)}</p>}
        </li>
      ))}
    </ol>
  );
}

/** Buyer sees every courier's own fee + time (+ rating) and picks one. */
function OfferList({ o, canSelect }: { o: Order; canSelect: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const offers = useQuery({ queryKey: ['offers', o.id], queryFn: async () => (await api.get<Offer[]>(`/orders/${o.id}/offers`)).data, refetchInterval: 8000 });
  const pick = useMutation({
    mutationFn: async (id: string) => (await api.post(`/orders/${o.id}/offers/${id}/select`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['order', o.id] }),
    onError: (e) => setErr(errorMessage(e, t)),
  });
  return (
    <QueryState query={offers} loading={<Loading rows={2} className="h-24" />} empty={<Alert tone="primary">{t('order.noOffers')}</Alert>}>
    {(data) => (
    <div className="space-y-3">
      {err && <Alert tone="danger">{err}</Alert>}
      {data.map((f) => (
        <div key={f.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-full bg-primary/12 text-primary"><Truck className="h-5 w-5" aria-hidden /></span>
            <div><p className="font-semibold">{f.courier_name}</p><p className="flex items-center gap-2 text-xs text-muted-fg"><span className="flex items-center gap-0.5"><Star className="h-3 w-3 fill-current" aria-hidden /><span className="sr-only">{t('order.courierRating')}: </span>{rating(f.courier_rating)}</span><span>{t('order.deliveries', { n: num(f.courier_deliveries ?? 0) })}</span></p>{f.note && <p className="mt-1 text-xs">{f.note}</p>}</div></div>
          <div className="flex items-center gap-5"><div className="text-right"><p className="text-xs text-muted-fg">{t('order.fee')}</p><p className="text-lg font-bold text-primary">{taka(f.fee)}</p></div><div className="text-right"><p className="text-xs text-muted-fg">{t('order.eta')}</p><p className="font-semibold">{t('order.minutes', { n: num(f.eta_minutes) })}</p></div>
            {canSelect && <Button onClick={() => pick.mutate(f.id)} loading={pick.isPending && pick.variables === f.id}>{t('order.selectCourier')}</Button>}</div>
        </div>
      ))}
    </div>
    )}
    </QueryState>
  );
}

const useMoney = (o: Order) => useQuery({ queryKey: ['order-money', o.id, o.status], queryFn: async () => (await api.get<OrderMoney>(`/orders/${o.id}/money`)).data });

const usePaymentMethods = () => useQuery({ queryKey: ['payment-methods'], queryFn: async () => (await api.get<PaymentMethodInfo[]>('/payments/methods')).data, staleTime: 60000 });

function FeePayment({ o }: { o: Order }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const methods = usePaymentMethods();
  const money = useMoney(o).data;
  const [f, setF] = useState({ method: 'bkash', sender_number: '', trx_id: '' });
  const [key, setKey] = useState(newIdemKey); // same key on retry of this submission -> never two payments
  const [err, setErr] = useState('');
  const submit = useMutation({
    mutationFn: async () => (await api.post(`/orders/${o.id}/fee-payment`, f, idem(key))).data,
    onSuccess: () => { setKey(newIdemKey()); qc.invalidateQueries({ queryKey: ['order', o.id] }); },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  // api mode: the provider's own checkout page. Its URL comes from our server; we only ever follow an https link.
  const checkout = useMutation({
    mutationFn: async () => (await api.post<{ redirect_url: string }>(`/orders/${o.id}/gateway-payment`, { method: f.method }, idem(key))).data,
    onSuccess: (d) => { setKey(newIdemKey()); if (d.redirect_url.startsWith('https://')) window.location.assign(d.redirect_url); else setErr(t('errors.generic')); },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  const wasRejected = o.events.some((e) => e.from_status === 'fee_verifying' && e.to_status === 'awaiting_fee_payment');
  const info = methods.data?.find((x) => x.method === f.method);
  const viaApi = info?.mode === 'api';
  const number = info?.number ?? undefined;
  const amount = money?.amount_due ?? o.delivery_fee;
  const methodName = f.method === 'bkash' ? 'bKash' : 'Nagad';
  const copyBox = 'flex min-h-[var(--control-h)] items-center justify-between rounded-lg border border-dashed border-primary bg-primary/10 pl-3 font-mono text-sm';
  return (
    <div className="card space-y-4 p-5">
      <h2 className="text-lg font-semibold">{t('order.payFeeTitle')}</h2>
      <p className="text-3xl font-extrabold tabular-nums text-primary">{taka(amount)}</p>
      {money && Number(money.items_via_platform) > 0 && <p className="text-sm text-muted-fg">{t('order.payBreakdown', { items: taka(money.items_via_platform), fee: taka(money.fee) })}</p>}
      <p className="text-sm text-muted-fg">{t('order.payHeld', { hours: num(money?.release_after_hours ?? 72) })}</p>
      {wasRejected && <Alert tone="danger">{t('order.paymentRejected')}</Alert>}
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('order.method')}><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="bkash">bKash</option><option value="nagad">Nagad</option></Select></Field>
      {viaApi ? (
        <>
          <p className="text-sm text-muted-fg">{t('order.gatewayHelp')}</p>
          <Button className="w-full sm:w-auto" loading={checkout.isPending} onClick={() => { setErr(''); checkout.mutate(); }}>{t('order.payWith', { method: methodName })}</Button>
        </>
      ) : (
        <>
          {/* a real sequence: the money leaves the buyer's wallet before there is anything to type */}
          <ol className="list-decimal space-y-3 pl-5 text-sm marker:font-semibold">
            <li className="space-y-2">
              <p>{t('order.payStep.send', { method: methodName })}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('order.sendTo')}><output className={copyBox}>{number ?? '—'}{number && <CopyButton text={number} />}</output></Field>
                <Field label={t('order.sendAmount')}><output className={copyBox}>{taka(amount)}<CopyButton text={String(amount)} /></output></Field>
              </div>
            </li>
            <li>{t('order.payStep.keep')}</li>
            <li className="space-y-2">
              <p>{t('order.payStep.enter')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('order.senderNumber')}><Input type="tel" inputMode="tel" autoComplete="tel" value={f.sender_number} onChange={(e) => setF({ ...f, sender_number: e.target.value })} placeholder="01XXXXXXXXX" /></Field>
                <Field label={t('order.trxId')}><Input autoComplete="off" autoCapitalize="characters" value={f.trx_id} onChange={(e) => setF({ ...f, trx_id: e.target.value.trim() })} /></Field>
              </div>
            </li>
          </ol>
          <Button loading={submit.isPending} disabled={!f.sender_number || f.trx_id.length < 6} onClick={() => { setErr(''); submit.mutate(); }}>{t('order.submitPayment')}</Button>
        </>
      )}
    </div>
  );
}

/** FEE_VERIFYING: either an admin is checking a TrxID, or a provider checkout is open / being confirmed. */
function PaymentWaiting({ o }: { o: Order }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: m } = useMoney(o);
  const [err, setErr] = useState('');
  const open = m?.payments.find((p) => p.channel === 'api' && p.status === 'initiated');
  const cancel = useMutation({
    mutationFn: async (pid: string) => (await api.post(`/orders/${o.id}/gateway-payment/${pid}/cancel`)).data,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['order', o.id] }); qc.invalidateQueries({ queryKey: ['order-money', o.id] }); },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  if (!open) return <Alert tone="primary">{t('order.verifying')}</Alert>;
  if (open.gateway_status === 'mismatch') return <Alert tone="warn">{t('order.gatewayReview')}</Alert>;
  return (
    <div className="card space-y-3 p-5">
      <Alert tone="primary">{t('order.gatewayWaiting')}</Alert>
      {err && <Alert tone="danger">{err}</Alert>}
      <Button variant="secondary" loading={cancel.isPending} onClick={() => { setErr(''); cancel.mutate(open.id); }}>{t('order.gatewayRetry')}</Button>
    </div>
  );
}

/** The provider sends the browser back here (bKash: ?paymentID=...&status=success|failure|cancel). The server asks
 *  the provider what really happened; the query string only says which payment to look at. */
export function GatewayReturnPage() {
  const { t } = useTranslation();
  const { id, method } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const ref = params.get('paymentID') ?? params.get('paymentId') ?? '';
  const status = params.get('status') ?? '';
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return; // StrictMode runs effects twice in dev; the server is idempotent anyway
    sent.current = true;
    if (!ref || !['success', 'failure', 'cancel'].includes(status) || !['bkash', 'nagad'].includes(method ?? '')) { setErr(t('errors.payment_not_found')); return; }
    api.post<Payment>(`/payments/${method}/return`, { payment_ref: ref, status })
      .then(() => { qc.invalidateQueries({ queryKey: ['order', id] }); navigate(`/app/orders/${id}`, { replace: true }); })
      .catch((e) => setErr(errorMessage(e, t)));
  }, [ref, status, method, id, navigate, qc, t]);
  return (
    <div className="mx-auto max-w-md space-y-4 py-10 text-center">
      {err ? <><Alert tone="danger">{err}</Alert><Link className="text-primary underline" to={`/app/orders/${id}`}>{t('order.backToOrder')}</Link></>
        : <><Skeleton className="mx-auto h-12 w-12 rounded-full" /><p className="text-muted-fg" role="status">{t('order.gatewayConfirming')}</p></>}
    </div>
  );
}

/** Where the money for this order is: paid in, held, released, refunded. Shown to every participant. */
function MoneyPanel({ o }: { o: Order }) {
  const { t } = useTranslation();
  const { data: m } = useMoney(o);
  if (!m || (Number(m.amount_due) === 0 && !m.refunds.length)) return null;
  const row = (label: string, value: string, strong = false) => <div className="flex justify-between gap-3 text-sm"><span className="text-muted-fg">{label}</span><span className={strong ? 'font-bold tabular-nums' : 'tabular-nums'}>{value}</span></div>;
  return (
    <div className="card space-y-3 p-5">
      <h2 className="font-semibold">{t('order.money')}</h2>
      {row(t('order.amountDue'), taka(m.amount_due), true)}
      {o.item_payment_method !== 'escrow' && <p className="text-xs text-muted-fg">{t('order.itemsCash')}</p>}
      {m.payments.map((p) => <div key={p.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 break-all font-mono text-xs">{t(`pay.${p.method}`)} · {p.trx_id ?? t('order.viaGateway')}</span><Badge tone={p.status === 'verified' ? 'success' : p.status === 'rejected' ? 'danger' : 'warn'}>{t(`order.payStatus.${p.status}`)}</Badge></div>)}
      {Number(m.held) > 0 && row(t('order.held'), taka(m.held))}
      {m.released_at && row(t('order.released'), dateFmt(m.released_at))}
      {m.my_earning !== null && <>{row(t('order.myEarning'), taka(m.my_earning), true)}{!m.released_at && <p className="text-xs text-muted-fg">{t('order.earningPending')}</p>}</>}
      {m.refunds.filter((r) => r.status !== 'rejected').map((r) => (
        <div key={r.id} className="space-y-1 rounded-lg bg-muted p-3">
          <div className="flex items-center justify-between gap-3"><span className="text-sm font-semibold">{t('order.refund')}</span><Badge tone={r.status === 'paid' ? 'success' : 'warn'}>{t(`order.refundStatus.${r.status}`)}</Badge></div>
          {row(t('order.refundAmount'), taka(r.buyer_amount))}
        </div>
      ))}
    </div>
  );
}

function ReviewBox({ o, context, label }: { o: Order; context: 'order' | 'delivery'; label: string }) {
  const { t } = useTranslation();
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const qc = useQueryClient();
  const mine = useMyReviews();
  const send = useMutation({ mutationFn: async () => api.post('/reviews', { context, context_id: o.id, rating: stars, comment: comment || null }), onSuccess: () => { setDone(true); void qc.invalidateQueries({ queryKey: ['my-reviews'] }); }, onError: (e) => setErr(errorMessage(e, t)) });
  const given = mine.data?.find((r) => r.context === context && r.context_id === o.id);
  if (given) return (
    <div className="card space-y-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{t('review.yours', { name: label })}</p><StarsGiven n={given.rating} /></div>
      {given.comment && <p className="whitespace-pre-line break-words text-sm text-muted-fg">{given.comment}</p>}
    </div>
  );
  if (done) return <Alert tone="success">{t('order.reviewSent', { name: label, n: num(stars) })}</Alert>;
  if (mine.isPending) return <Skeleton className="h-40" />; // never offer the form before knowing it is still wanted
  return (
    <div className="card space-y-3 p-4">
      <p className="font-medium">{label}</p>
      {err && <p className="text-xs text-danger" role="alert">{err}</p>}
      <div className="flex gap-1" role="radiogroup" aria-label={label}>{[1, 2, 3, 4, 5].map((n) => <button type="button" role="radio" aria-checked={stars === n} key={n} className="icon-btn" onClick={() => setStars(n)} aria-label={t('contract.rating', { n: num(n) })}><Star className={`h-7 w-7 ${n <= stars ? 'fill-rating text-rating' : 'text-muted-fg'}`} aria-hidden /></button>)}</div>
      <Textarea rows={2} aria-label={t('contract.comment')} placeholder={t('contract.comment')} value={comment} onChange={(e) => setComment(e.target.value)} />
      <Button size="sm" loading={send.isPending} onClick={() => send.mutate()}>{t('contract.sendReview')}</Button>
    </div>
  );
}

/** Delivered but not yet confirmed: until when a problem can still be reported. */
function DisputeWindow({ o, since }: { o: Order; since: string }) {
  const { t } = useTranslation();
  const hours = useMoney(o).data?.release_after_hours;
  if (!hours) return null;
  const until = new Date(new Date(since).getTime() + hours * 3_600_000).toISOString();
  return <Alert tone="warn">{t('order.disputeUntil', { date: dateFmt(until) })}</Alert>;
}

/** The buyer's proof at the door or at a shop's counter: given only once the parcel is in hand. */
function HandoffCode({ id, counter }: { id: string; counter?: boolean }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['handoff-code', id], queryFn: async () => (await api.get<{ code: string }>(`/orders/${id}/handoff-code`)).data, gcTime: 0, staleTime: Infinity });
  return (
    <section aria-labelledby="code-h" className="card space-y-1 border-2 border-primary p-4 text-center">
      <h2 id="code-h" className="font-semibold">{t(counter ? 'order.counter.buyerTitle' : 'order.code.title')}</h2>
      <QueryState query={query} loading={<Loading rows={1} className="h-12" />} compact>{(d) => <p className="font-mono text-4xl font-bold tracking-[0.4em]">{d.code}</p>}</QueryState>
      <p className="text-sm text-muted-fg">{t(counter ? 'order.counter.buyerHint' : 'order.code.hint')}</p>
    </section>
  );
}

export function OrderDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const loc = useLocation();
  const me = useAuth((s) => s.me)!;
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [ending, setEnding] = useState<'cancel' | 'reject' | null>(null);
  const [counter, setCounter] = useState(false); // the shop's handover sheet
  const query = useQuery({ queryKey: ['order', id], queryFn: async () => (await api.get<Order>(`/orders/${id}`)).data, refetchInterval: 10000 });
  const o = query.data;
  const act = useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: object }) => (await api.post(`/orders/${id}/${path}`, body)).data,
    onSuccess: () => { setErr(''); setCounter(false); for (const key of [['order', id], ['orders'], ['shop']]) void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => { setCounter(false); setErr(errorMessage(e, t)); },
  });
  if (!o) return <QueryState query={query} loading={<Loading rows={2} className="h-48" />}>{() => null}</QueryState>;
  const isBuyer = o.buyer_id === me.id, isSeller = o.seller_id === me.id, isCourier = o.courier_id === me.id;
  // a notification or the dashboard names /app/orders/<id>; what I sold lives under Sales orders (menu, crumbs)
  if (isSeller && me.account_type === 'user' && loc.pathname.startsWith('/app/orders/')) return <Navigate to={`/app/sales/${o.id}${loc.hash}`} state={loc.state} replace />;
  // the courier's steps and proof of handoff live on their own screen
  if (isCourier && me.account_type === 'delivery') return <Navigate to={`/delivery/jobs/${o.id}`} replace />;
  const delivered = o.events.filter((e) => e.to_status === 'delivered').at(-1);
  const btn = (path: string, label: string, variant: 'primary' | 'secondary' | 'danger' = 'primary', body?: object) => <Button variant={variant} loading={act.isPending && act.variables?.path === path} onClick={() => act.mutate({ path, body })}>{label}</Button>;

  return (
    <div className="space-y-6">
      <PageHeader title={`${t('order.title')} ${o.order_no}`} actions={<div className="flex flex-wrap items-center gap-2">
        {/* the courier is in the chat only once assigned (same rule as backend services/chat.py) */}
        {(isBuyer || isSeller || (isCourier && !['awaiting_fee_payment', 'fee_verifying'].includes(o.status))) && <LinkButton to={`/app/messages?context=${o.id}`} size="sm" variant="secondary"><MessageSquare className="h-4 w-4" aria-hidden />{t('chat.openOrder')}</LinkButton>}
        <OrderStatusBadge status={o.status} />
      </div>} />
      {err && <Alert tone="danger">{err}</Alert>}
      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="min-w-0 space-y-6">
          <div className="card divide-y divide-border">
            {o.items.map((i, k) => <div key={k} className="flex justify-between gap-3 p-4"><span className="min-w-0 break-words">{i.title_snapshot} × {num(i.quantity)}</span><b className="shrink-0">{taka(Number(i.unit_price) * i.quantity)}</b></div>)}
            <div className="flex justify-between p-4 text-sm text-muted-fg"><span>{t('checkout.total')}</span><span>{taka(o.items_total)}</span></div>
            {Number(o.delivery_fee) > 0 && <div className="flex justify-between p-4 text-sm text-muted-fg"><span>{t('order.fee')}</span><span>{taka(o.delivery_fee)}</span></div>}
          </div>

          {/* ---- seller actions ---- */}
          {isSeller && (
            <div className="flex flex-wrap gap-2">
              {o.status === 'placed' && <>{btn('accept', t('order.accept'))}<Button variant="danger" loading={act.isPending && act.variables?.path === 'reject'} onClick={() => setEnding('reject')}>{t('order.reject')}</Button></>}
              {o.status === 'seller_accepted' && btn('ready', t('order.ready'))}
              {o.status === 'ready_for_pickup' && (o.shop_id ? <Button onClick={() => setCounter(true)}>{t('order.handover')}</Button> : btn('handover', t('order.handover')))}
            </div>
          )}
          {/* ---- buyer actions ---- */}
          {isBuyer && (
            <div className="space-y-4">
              {o.fulfillment === 'delivery' && ['courier_assigned', 'picked_up_by_courier', 'out_for_delivery'].includes(o.status) && <HandoffCode id={o.id} />}
              {o.shop_id && o.status === 'ready_for_pickup' && <HandoffCode id={o.id} counter />}
              {o.status === 'awaiting_courier_selection' && <section data-section="offers" className="space-y-3"><h2 className="text-lg font-semibold">{t('order.offers')}</h2><OfferList o={o} canSelect /></section>}
              {o.status === 'awaiting_fee_payment' && <><FeePayment o={o} /><Button variant="ghost" onClick={() => act.mutate({ path: 'change-courier' })}>{t('order.changeCourier')}</Button></>}
              {o.status === 'fee_verifying' && <PaymentWaiting o={o} />}
              {o.status === 'ready_for_pickup' && <div className="flex gap-2">{btn('handover', t('order.handover'))}</div>}
              {o.status === 'delivered' && delivered && <DisputeWindow o={o} since={delivered.created_at} />}
              {o.status === 'delivered' && <div className="flex flex-wrap gap-2">{btn('confirm-received', t('order.confirmReceived'))}<Button variant="secondary" onClick={() => setDisputeOpen(true)}>{t('order.dispute')}</Button></div>}
              {['placed', 'seller_accepted', 'awaiting_courier_selection', 'awaiting_fee_payment', 'ready_for_pickup'].includes(o.status) && <Button variant="ghost" className="text-danger" onClick={() => setEnding('cancel')}>{t('order.cancel')}</Button>}
              {o.status === 'completed' && <><ReviewBox o={o} context="order" label={t('listing.sellerLabel')} />{o.courier_id && <ReviewBox o={o} context="delivery" label={t('role.delivery')} />}</>}
            </div>
          )}
          {isSeller && o.status === 'completed' && <ReviewBox o={o} context="order" label={t('order.buyerLabel')} />}
        </div>
        <div className="h-fit space-y-6"><MoneyPanel o={o} /><div className="card p-5"><h2 className="mb-4 font-semibold">{t('order.timeline')}</h2><Timeline o={o} /></div></div>
      </div>
      {counter && <HandoffSheet at="counter" open busy={act.isPending} onClose={() => setCounter(false)} onDone={({ code, reason }) => act.mutate({ path: 'handover', body: code ? { code } : { no_code_reason: reason } })} />}
      {ending === 'reject' && o.shop_id && <RejectDialog open onClose={() => setEnding(null)} onReject={(why) => { act.mutate({ path: 'reject', body: { reason: why } }); setEnding(null); }} />}
      <ConfirmDialog open={ending !== null && !(ending === 'reject' && !!o.shop_id)} onClose={() => setEnding(null)} danger
        title={t(`order.confirm.${ending ?? 'cancel'}Title`)} body={t(`order.confirm.${ending ?? 'cancel'}Body`)} confirmLabel={t(`order.confirm.${ending ?? 'cancel'}Yes`)}
        onConfirm={() => { if (ending) act.mutate({ path: ending, body: { reason: null } }); setEnding(null); }} />
      <Modal open={disputeOpen} onClose={() => setDisputeOpen(false)} title={t('order.dispute')}>
        <div className="space-y-3"><Field label={t('contract.disputeReason')}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field><Button variant="danger" disabled={reason.trim().length < 3} onClick={() => { act.mutate({ path: 'dispute', body: { reason } }); setDisputeOpen(false); }}>{t('order.dispute')}</Button></div>
      </Modal>
    </div>
  );
}
