import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ContractStatusBadge, MilestoneBody, MilestoneCounts, Timeline, Totals } from '@/components/contracts';
import { OtpInput } from '@/components/OtpInput';
import { PrivateImage } from '@/components/PrivateImage';
import { Alert, Badge, Button, ErrorState, Field, Input, LinkButton, Loading, Modal, OrderStatusBadge, PageHeader, QueryState, Select, Skeleton, Textarea } from '@/components/ui';
import { DataTable } from '@/components/ui/DataTable';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage, type ContractSummary, type ContractWorkspace, type Order, type Payment, type Payout, type Refund } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { useAuth } from '@/store/auth';
import { AdminTable, ReasonModal, useAct, useAdminList } from './shared';

// -------------------------------------------------------------- Dashboard
const STAT_PAGE: Record<string, string> = {
  users: '/admin/users', kyc_pending: '/admin/kyc', applications_pending: '/admin/applications', orders_total: '/admin/orders', orders_active: '/admin/orders', payments_to_verify: '/admin/payments',
  payouts_pending: '/admin/payouts', reports_open: '/admin/reports', recovery_pending: '/admin/recovery', refunds_pending: '/admin/refunds', contract_disputes: '/admin/contracts', email_claims_pending: '/admin/email-claims',
};
export function AdminHome() {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['admin', 'stats'], queryFn: async () => (await api.get<Record<string, number>>('/admin/stats')).data, refetchInterval: 15000 });
  return (
    <div>
      <PageHeader title={t('admin.console')} />
      <QueryState query={query} loading={<Loading rows={8} grid="grid grid-cols-2 gap-3 lg:grid-cols-4" className="h-24" />}>
        {(data) => (
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Object.entries(data).map(([k, v]) => (
              <li key={k}><Link to={STAT_PAGE[k] ?? '/admin'} className="card card-hover block h-full p-4"><span className="block text-3xl font-bold tabular-nums">{num(v)}</span><span className="text-sm text-muted-fg">{t(`admin.stats.${k}`)}</span></Link></li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}

// -------------------------------------------------------------------- KYC
interface KycRow { id: string; user_id: string; full_name: string; name_on_nid: string; submitted_at: string; account_type: string }
interface KycFull { name_on_nid: string; nid: string; dob: string; user: { full_name: string; email: string; phone: string }; files: Record<string, string | null> }

function KycDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const act = useAct();
  const d = useQuery({ queryKey: ['admin', 'kyc', id], queryFn: async () => (await api.get<KycFull>(`/admin/kyc/${id}`)).data, refetchInterval: false });
  const [imgs, setImgs] = useState<Record<string, string>>({});
  useEffect(() => { // images need the auth header -> fetch as blob, never expose a public URL
    if (!d.data) return;
    let dead = false;
    const urls: string[] = [];
    Object.entries(d.data.files).forEach(async ([k, path]) => {
      if (!path) return;
      const r = await api.get(path, { responseType: 'blob' });
      const u = URL.createObjectURL(r.data);
      urls.push(u);
      if (!dead) setImgs((p) => ({ ...p, [k]: u }));
    });
    return () => { dead = true; urls.forEach(URL.revokeObjectURL); };
  }, [d.data]);
  const side: Record<string, string> = { front: t('kyc.front'), back: t('kyc.back'), selfie: t('kyc.selfie') };
  return (
    <Modal open wide onClose={onClose} title={t('admin.kycReview')}>
      {!d.data ? (d.isError ? <ErrorState error={d.error} onRetry={() => void d.refetch()} /> : <Skeleton className="h-40" />) : (
        <div className="space-y-4">
          {/* one column on phones: long email addresses and numbers never run into each other */}
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {[[t('auth.fullName'), d.data.user.full_name], [t('kyc.nameOnNid'), d.data.name_on_nid], [t('admin.nidNumber'), d.data.nid], [t('kyc.dob'), d.data.dob], [t('auth.email'), d.data.user.email], [t('auth.phone'), d.data.user.phone]].map(([k, v]) => (
              <div key={k} className="min-w-0"><dt className="text-muted-fg">{k}</dt><dd className="break-all font-medium">{v}</dd></div>
            ))}
          </dl>
          <div className="grid grid-cols-2 gap-2">{['front', 'back', 'selfie'].map((k) => imgs[k] && <a key={k} href={imgs[k]} target="_blank" rel="noreferrer"><img src={imgs[k]} alt={side[k]} className="rounded-lg border border-border" /></a>)}</div>
          {act.err && <Alert tone="danger">{act.err}</Alert>}
          <Button loading={act.isPending} onClick={() => act.mutate({ path: `/admin/kyc/${id}/approve` }, { onSuccess: onClose })}>{t('common.approve')}</Button>
          <div className="space-y-2 border-t border-border pt-4"><Field label={t('admin.rejectReason')} hint={t('admin.closedNote')}><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><Button variant="danger" disabled={reason.trim().length < 3} onClick={() => act.mutate({ path: `/admin/kyc/${id}/reject`, body: { reason } }, { onSuccess: onClose })}>{t('common.reject')}</Button></div>
        </div>
      )}
    </Modal>
  );
}
export function AdminKyc() {
  const { t } = useTranslation();
  const query = useAdminList<KycRow>('kyc', '/admin/kyc');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <PageHeader title={t('admin.kycQueue')} />
      <AdminTable query={query} empty={t('admin.empty.kyc')} label={t('admin.kycQueue')} rowKey={(k) => k.id} onOpen={(k) => setOpen(k.id)} find={(k) => `${k.full_name} ${k.name_on_nid}`}
        columns={[
          { header: t('common.name'), cell: (k) => <span className="font-medium">{k.full_name}</span> },
          { header: t('nav.accountType'), cell: (k) => <Badge tone="primary">{t(`role.${k.account_type}`)}</Badge> },
          { header: t('kyc.nameOnNid'), cell: (k) => k.name_on_nid },
          { header: t('common.date'), nowrap: true, cell: (k) => dateFmt(k.submitted_at) },
        ]}
        actions={(k) => <Button size="sm" onClick={() => setOpen(k.id)}>{t('common.view')}</Button>} />
      {open && <KycDetail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

// --------------------------------------------------------- Account recovery
interface RecoveryRow { id: string; user_id: string; full_name: string; status: string; factors: Record<string, boolean>; account_status: string; account_created_at: string; last_login_at: string | null; ip: string | null; user_agent: string | null; created_at: string; usable_after: string | null }
// every request is checked for password and account_open; `nid` only for delivery / shop accounts (a user account has
// none), `email` only when the start came by mail link
const FACTORS = ['email', 'nid', 'password', 'account_open'] as const;
const CORE_FACTORS = ['password', 'account_open'] as const;
const checked = (factors: Record<string, boolean>) => FACTORS.filter((f) => f in factors);
const allPassed = (factors: Record<string, boolean>) => CORE_FACTORS.every((f) => factors[f]) && checked(factors).every((f) => factors[f]);

function RecoveryDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const act = useAct();
  const d = useQuery({ queryKey: ['admin', 'recovery', id], queryFn: async () => (await api.get<{ request: RecoveryRow; recent_events: { action: string; at: string }[] }>(`/admin/recovery/${id}`)).data });
  const r = d.data?.request;
  return (
    <Modal open wide onClose={onClose} title={t('admin.recoveryReview')}>
      {!r ? (d.isError ? <ErrorState error={d.error} onRetry={() => void d.refetch()} /> : <Skeleton className="h-40" />) : (
        <div className="space-y-4">
          <Alert tone="warn">{t('admin.recoveryHelp')}</Alert>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-fg">{t('auth.fullName')}</dt><dd className="font-medium">{r.full_name}</dd></div>
            <div><dt className="text-muted-fg">{t('common.status')}</dt><dd>{t(`account.${r.account_status}`)}</dd></div>
            <div><dt className="text-muted-fg">{t('admin.accountAge')}</dt><dd>{dateFmt(r.account_created_at)}</dd></div>
            <div><dt className="text-muted-fg">{t('admin.requestedFrom')}</dt><dd className="break-all">{r.user_agent} · {r.ip}</dd></div>
          </dl>
          <div><h3 className="mb-2 text-sm font-semibold">{t('admin.factors')}</h3><ul className="flex flex-wrap gap-2">{checked(r.factors).map((f) => <li key={f}><Badge tone={r.factors[f] ? 'success' : 'danger'}>{r.factors[f] ? '✓' : '✗'} {t(`admin.factor.${f}`)}<span className="sr-only">: {t(r.factors[f] ? 'common.yes' : 'common.no')}</span></Badge></li>)}</ul></div>
          <div><h3 className="mb-2 text-sm font-semibold">{t('admin.recentEvents')}</h3><ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-muted-fg" tabIndex={0}>{d.data?.recent_events.map((e, i) => <li key={i}>{t(`auditAction.${e.action}`, { defaultValue: e.action })} · {dateFmt(e.at)}</li>)}</ul></div>
          {act.err && <Alert tone="danger">{act.err}</Alert>}
          <Button loading={act.isPending} disabled={!allPassed(r.factors)} onClick={() => act.mutate({ path: `/admin/recovery/${id}/approve` }, { onSuccess: onClose })}>{t('common.approve')}</Button>
          <div className="space-y-2 border-t border-border pt-4"><Field label={t('common.reason')}><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><Button variant="danger" disabled={reason.trim().length < 3} onClick={() => act.mutate({ path: `/admin/recovery/${id}/reject`, body: { reason } }, { onSuccess: onClose })}>{t('common.reject')}</Button></div>
        </div>
      )}
    </Modal>
  );
}

export function AdminRecovery() {
  const { t } = useTranslation();
  const query = useAdminList<RecoveryRow>('recovery', '/admin/recovery');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <PageHeader title={t('admin.recoveryQueue')} />
      <AdminTable query={query} empty={t('admin.empty.recovery')} label={t('admin.recoveryQueue')} rowKey={(r) => r.id} onOpen={(r) => setOpen(r.id)} find={(r) => r.full_name}
        columns={[{ header: t('auth.fullName'), cell: (r) => <span className="font-medium">{r.full_name}</span> }, { header: t('common.date'), nowrap: true, cell: (r) => dateFmt(r.created_at) }]}
        actions={(r) => <Button size="sm" onClick={() => setOpen(r.id)}>{t('common.view')}</Button>} />
      {open && <RecoveryDetail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

// ------------------------------------------------------------ Applications
interface AppRow {
  account_id: string; account_type: 'delivery' | 'shop'; full_name: string; account_status: string; approval_status: string;
  address: string; vehicle?: string; shop_name?: string; has_trade_license?: boolean;
}
/** Delivery and shop accounts waiting for the admin (approval needs the account's NID approved first). */
export function AdminApplications() {
  const { t } = useTranslation();
  const query = useAdminList<AppRow>('applications', '/admin/applications');
  const act = useAct();
  const [rejecting, setRejecting] = useState<AppRow | null>(null);
  const vehicle = (v?: string) => (v ? t(`delivery.vehicles.${v}`) : '');
  const approve = (r: AppRow) => `/admin/applications/${r.account_id}/approve`;
  return (
    <div>
      <PageHeader title={t('nav.applications')} sub={t('admin.applicationsSub')} />
      {act.err && !rejecting && <Alert tone="danger">{act.err}</Alert>}
      <AdminTable query={query} empty={t('admin.empty.applications')} label={t('nav.applications')} rowKey={(r) => r.account_id} find={(r) => `${r.full_name} ${r.shop_name ?? ''} ${r.address}`}
        columns={[
          { header: t('common.name'), cell: (r) => <><span className="font-medium">{r.full_name}</span>{r.shop_name && <span className="block text-xs text-muted-fg">{r.shop_name}</span>}</> },
          { header: t('nav.accountType'), cell: (r) => <Badge tone="primary">{t(`role.${r.account_type}`)}</Badge> },
          { header: t('admin.nidStep'), cell: (r) => <Badge tone={r.account_status === 'active' ? 'success' : 'warn'}>{t(`account.${r.account_status}`)}</Badge> },
          { header: t('admin.address'), cell: (r) => r.address },
          { header: t('delivery.vehicle'), cell: (r) => vehicle(r.vehicle) || '—' },
        ]}
        actions={(r) => <>
          <Button size="sm" disabled={r.account_status !== 'active'} title={r.account_status !== 'active' ? t('errors.kyc_required') : undefined}
            loading={act.isPending && act.variables?.path === approve(r)} onClick={() => act.mutate({ path: approve(r) })}>{t('common.approve')}</Button>
          <Button size="sm" variant="danger" onClick={() => { act.reset(); setRejecting(r); }}>{t('common.reject')}</Button>
        </>} />
      {rejecting && <ReasonModal title={t('admin.rejectApplication')} busy={act.isPending} error={act.err} onClose={() => setRejecting(null)}
        onSubmit={(reason) => act.mutate({ path: `/admin/applications/${rejecting.account_id}/reject`, body: { reason } }, { onSuccess: () => setRejecting(null) })}><p className="font-medium">{rejecting.full_name}</p></ReasonModal>}
    </div>
  );
}

// ----------------------------------------------------- Payments & payouts
export function AdminPayments() {
  const { t } = useTranslation();
  const query = useAdminList<Payment>('payments', '/admin/payments');
  const act = useAct();
  const [rej, setRej] = useState<Payment | null>(null);
  const [polled, setPolled] = useState<Record<string, number> | null>(null);
  const poll = (
    <Button variant="secondary" loading={act.isPending && act.variables?.path === '/admin/payments/gateway/poll'}
      onClick={() => act.mutate({ path: '/admin/payments/gateway/poll' }, { onSuccess: (d) => setPolled(d as Record<string, number>) })}>{t('admin.gatewayPoll')}</Button>
  );
  return (
    <div>
      <PageHeader title={t('nav.payments')} sub={t('admin.paymentsHelp')} actions={poll} />
      {act.err && !rej && <Alert tone="danger">{act.err}</Alert>}
      {polled && <Alert tone="primary">{t('admin.gatewayPolled', { checked: num(polled.checked ?? 0), verified: num(polled.verified ?? 0), failed: num(polled.failed ?? 0), errors: num(polled.errors ?? 0) })}</Alert>}
      <AdminTable query={query} empty={t('admin.empty.payments')} label={t('nav.payments')} rowKey={(p) => p.id} find={(p) => `${p.trx_id ?? ''} ${p.method}`}
        columns={[
          { header: t('order.trxId'), cell: (p) => <span className="break-all font-mono font-medium">{p.trx_id}</span> },
          { header: t('order.method'), cell: (p) => <><Badge tone="primary">{t(`pay.${p.method}`)}</Badge><span className="block pt-1 text-xs text-muted-fg">{t(`admin.purpose.${p.purpose}`)}</span></> },
          { header: t('common.amount'), numeric: true, cell: (p) => <><b>{taka(p.amount)}</b>{Number(p.items_amount) > 0 && <span className="block text-xs text-muted-fg">{t('order.payBreakdown', { items: taka(p.items_amount), fee: taka(p.fee_amount) })}</span>}</> },
          { header: t('common.date'), nowrap: true, cell: (p) => dateFmt(p.created_at) },
        ]}
        actions={(p) => <><Button size="sm" loading={act.isPending && act.variables?.path.includes(p.id)} onClick={() => act.mutate({ path: `/admin/payments/${p.id}/verify`, money: true })}>{t('admin.verifyPayment')}</Button><Button size="sm" variant="danger" onClick={() => { act.reset(); setRej(p); }}>{t('common.reject')}</Button></>} />
      {rej && <ReasonModal title={t('admin.rejectPayment')} busy={act.isPending} error={act.err} onClose={() => setRej(null)}
        onSubmit={(reason) => act.mutate({ path: `/admin/payments/${rej.id}/reject`, body: { reason }, money: true }, { onSuccess: () => setRej(null) })}><p className="font-mono text-sm">{rej.trx_id} · {taka(rej.amount)}</p></ReasonModal>}
    </div>
  );
}

interface PayoutDue { payee_id: string; payee_kind: 'courier' | 'seller'; payee_name: string; balance: string; method: string | null; receiver_number: string | null }

export function AdminPayouts() {
  const { t } = useTranslation();
  const due = useAdminList<PayoutDue>('payouts-due', '/admin/payouts/due');
  const history = useAdminList<Payout>('payouts', '/admin/payouts');
  const act = useAct();
  const [sel, setSel] = useState<PayoutDue | null>(null);
  const [f, setF] = useState({ amount: '', trx_id: '' });
  const open = (d: PayoutDue) => { act.reset(); setF({ amount: d.balance, trx_id: '' }); setSel(d); };
  const [csvErr, setCsvErr] = useState('');
  const download = useMutation({
    mutationFn: async () => (await api.get<Blob>('/admin/payouts/due.csv', { responseType: 'blob' })).data,
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `payouts-due-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => setCsvErr(errorMessage(e, t)),
  });
  const csvBtn = <Button variant="secondary" loading={download.isPending} disabled={!due.data?.length} onClick={() => { setCsvErr(''); download.mutate(); }}>{t('admin.downloadCsv')}</Button>;
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.payouts')} sub={t('admin.payoutsHelp')} actions={csvBtn} />
      {csvErr && <Alert tone="danger">{csvErr}</Alert>}
      <section><h2 className="mb-3 font-semibold">{t('admin.payoutsDue')}</h2>
        <AdminTable query={due} empty={t('admin.empty.payoutsDue')} label={t('admin.payoutsDue')} rowKey={(d) => `${d.payee_kind}-${d.payee_id}`} onOpen={(d) => d.receiver_number && open(d)} find={(d) => d.payee_name}
          columns={[
            { header: t('admin.payee'), cell: (d) => <><span className="font-medium">{d.payee_name}</span><span className="block text-xs font-normal text-muted-fg">{t(`admin.payeeKind.${d.payee_kind}`)}</span></> },
            { header: t('admin.balance'), numeric: true, cell: (d) => <b>{taka(d.balance)}</b> },
            { header: t('admin.receiver'), cell: (d) => (d.receiver_number ? <span className="font-mono text-xs">{t(`pay.${d.method}`)} · {d.receiver_number}</span> : <Badge tone="warn">{t('admin.noWallet')}</Badge>) },
          ]}
          actions={(d) => <Button size="sm" disabled={!d.receiver_number} onClick={() => open(d)}>{t('admin.markPaid')}</Button>} />
      </section>
      <section><h2 className="mb-3 font-semibold">{t('admin.payoutHistory')}</h2>
        <AdminTable query={history} empty={t('admin.empty.payouts')} label={t('admin.payoutHistory')} rowKey={(p) => p.id}
          columns={[
            { header: t('common.date'), nowrap: true, cell: (p) => dateFmt(p.paid_at) },
            { header: t('admin.payee'), cell: (p) => <>{t(`admin.payeeKind.${p.payee_kind}`)} <span className="font-mono text-xs text-muted-fg">{p.payee_id.slice(0, 8)}</span></> },
            { header: t('common.amount'), numeric: true, cell: (p) => <b>{taka(p.amount)}</b> },
            { header: t('order.trxId'), cell: (p) => <span className="break-all font-mono text-xs">{t(`pay.${p.method}`)} · {p.trx_id}</span> },
          ]} />
      </section>
      <Modal open={!!sel} onClose={() => setSel(null)} title={t('admin.markPaid')}>
        {sel && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (f.trx_id.length >= 6 && f.amount) act.mutate({ path: '/admin/payouts', body: { payee_id: sel.payee_id, payee_kind: sel.payee_kind, amount: f.amount, trx_id: f.trx_id }, money: true }, { onSuccess: () => setSel(null) }); }}>
            <Alert tone="primary"><b>{sel.payee_name}</b> · <span className="font-mono">{t(`pay.${sel.method}`)} {sel.receiver_number}</span></Alert>
            <Field label={t('common.amount')} hint={`${t('admin.balance')}: ${taka(sel.balance)}`}><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label={t('order.trxId')}><Input autoComplete="off" value={f.trx_id} onChange={(e) => setF({ ...f, trx_id: e.target.value.trim() })} /></Field>
            {act.err && <Alert tone="danger">{act.err}</Alert>}
            <Button className="w-full" disabled={f.trx_id.length < 6 || !f.amount} loading={act.isPending}>{t('admin.markPaid')}</Button>
          </form>
        )}
      </Modal>
    </div>
  );
}

// --------------------------------------------------------------------- Refunds
const BEARERS = ['courier', 'buyer', 'seller', 'platform'] as const;

/** Propose a refund for a disputed (or cancelled-after-payment) order. Approval is a separate step on the Refunds page. */
function RefundProposal({ o, onClose }: { o: Order; onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAct();
  const escrow = o.item_payment_method === 'escrow';
  const [f, setF] = useState({ item_refund: escrow ? o.items_total : '0', fee_bearer: o.status === 'cancelled' ? 'courier' : 'seller', reason: '' });
  return (
    <Modal open onClose={onClose} title={`${t('admin.proposeRefund')} ${o.order_no}`}>
      <div className="space-y-3">
        <Alert tone="primary">{t('admin.refundHelp')}</Alert>
        {escrow ? <Field label={t('admin.itemRefund')} hint={`≤ ${taka(o.items_total)}`}><Input inputMode="decimal" value={f.item_refund} onChange={(e) => setF({ ...f, item_refund: e.target.value })} /></Field> : <p className="text-sm text-muted-fg">{t('order.itemsCash')}</p>}
        <Field label={t('admin.feeBearer')}><Select value={f.fee_bearer} disabled={o.status === 'cancelled'} onChange={(e) => setF({ ...f, fee_bearer: e.target.value })}>{BEARERS.map((b) => <option key={b} value={b}>{t(`admin.bearer.${b}`)}</option>)}</Select></Field>
        <Field label={t('common.reason')}><Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {act.err && <Alert tone="danger">{act.err}</Alert>}
        <Button className="w-full" disabled={f.reason.trim().length < 3} loading={act.isPending} onClick={() => act.mutate({ path: `/admin/orders/${o.id}/refunds`, body: f, money: true }, { onSuccess: onClose })}>{t('common.submit')}</Button>
      </div>
    </Modal>
  );
}

function RefundPay({ r, onClose }: { r: Refund; onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAct();
  const [trx, setTrx] = useState('');
  const recv = useQuery({ queryKey: ['admin', 'refund-receiver', r.id], queryFn: async () => (await api.get<{ method: string; number: string | null }>(`/admin/refunds/${r.id}/receiver`)).data });
  return (
    <Modal open onClose={onClose} title={t('admin.sendRefund')}>
      <div className="space-y-3">
        <p className="text-3xl font-extrabold tabular-nums text-primary">{taka(r.buyer_amount)}</p>
        {r.gateway_refund && <>
          <p className="text-sm text-muted-fg">{t('admin.refundGatewayHelp')}</p>
          <Button className="w-full" loading={act.isPending && act.variables?.path.endsWith('pay-gateway')} onClick={() => act.mutate({ path: `/admin/refunds/${r.id}/pay-gateway`, money: true }, { onSuccess: onClose })}>{t('admin.refundGateway')}</Button>
          <p className="text-center text-xs text-muted-fg">{t('admin.refundManualFallback')}</p>
        </>}
        {recv.data ? <Alert tone="primary">{t('admin.receiver')}: <span className="font-mono">{t(`pay.${recv.data.method}`)} · {recv.data.number ?? '—'}</span></Alert> : recv.isError ? <ErrorState error={recv.error} onRetry={() => void recv.refetch()} /> : <Skeleton className="h-10" />}
        <Field label={t('order.trxId')}><Input autoComplete="off" value={trx} onChange={(e) => setTrx(e.target.value.trim())} /></Field>
        {act.err && <Alert tone="danger">{act.err}</Alert>}
        <Button className="w-full" disabled={trx.length < 6} loading={act.isPending} onClick={() => act.mutate({ path: `/admin/refunds/${r.id}/pay`, body: { trx_id: trx }, money: true }, { onSuccess: onClose })}>{t('admin.sendRefund')}</Button>
      </div>
    </Modal>
  );
}

export function AdminRefunds() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('pending_approval');
  const query = useAdminList<Refund>('refunds', '/admin/refunds', { status: status || undefined });
  const act = useAct();
  const [paying, setPaying] = useState<Refund | null>(null);
  const [rejecting, setRejecting] = useState<Refund | null>(null);
  const statuses = ['pending_approval', 'approved', 'paid', 'rejected'];
  return (
    <div>
      <PageHeader title={t('nav.refunds')} actions={<Select className="!w-56" aria-label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t('common.all')}</option>{statuses.map((s) => <option key={s} value={s}>{t(`order.refundStatus.${s}`)}</option>)}</Select>} />
      {act.err && !rejecting && <Alert tone="danger">{act.err}</Alert>}
      <AdminTable query={query} empty={t('admin.empty.refunds')} label={t('nav.refunds')} rowKey={(r) => r.id} find={(r) => `${r.reason} ${r.order_id}`}
        emptyAction={status ? <Button variant="secondary" onClick={() => setStatus('')}>{t('admin.showAll')}</Button> : undefined}
        columns={[
          { header: t('order.refundAmount'), numeric: true, cell: (r) => <b>{taka(r.buyer_amount)}</b> },
          { header: t('common.date'), cell: (r) => <><span className="whitespace-nowrap">{dateFmt(r.created_at)}</span><span className="block font-mono text-xs text-muted-fg">{r.order_id.slice(0, 8)} · {t(`order.status.${r.from_status}`)}</span></> },
          { header: t('admin.feeBearer'), cell: (r) => <span className="text-xs">{t(`admin.bearer.${r.fee_bearer}`)}</span> },
          { header: t('common.reason'), cell: (r) => <span className="text-xs">{r.reason}{r.reject_reason && <span className="block text-danger">{r.reject_reason}</span>}</span> },
          { header: t('common.status'), cell: (r) => <Badge tone={r.status === 'paid' ? 'success' : r.status === 'rejected' ? 'danger' : 'warn'}>{t(`order.refundStatus.${r.status}`)}</Badge> },
        ]}
        actions={(r) => (
          <>
            {r.status === 'pending_approval' && <><Button size="sm" onClick={() => act.mutate({ path: `/admin/refunds/${r.id}/approve`, money: true })}>{t('common.approve')}</Button><Button size="sm" variant="danger" onClick={() => { act.reset(); setRejecting(r); }}>{t('common.reject')}</Button></>}
            {r.status === 'approved' && <Button size="sm" onClick={() => setPaying(r)}>{t('admin.sendRefund')}</Button>}
          </>
        )} />
      {paying && <RefundPay r={paying} onClose={() => setPaying(null)} />}
      {rejecting && <ReasonModal title={t('admin.rejectRefund')} busy={act.isPending} error={act.err} onClose={() => setRejecting(null)}
        onSubmit={(reason) => act.mutate({ path: `/admin/refunds/${rejecting.id}/reject`, body: { reason }, money: true }, { onSuccess: () => setRejecting(null) })} />}
    </div>
  );
}

// --------------------------------------------------------------- Reconciliation
interface Recon {
  generated_at: string; ok: boolean; verified_payments: string; payouts_paid: string; refunds_paid: string; expected_escrow: string; escrow_balance: string;
  balances_by_kind: Record<string, string>; issues: { code: string; ref: string | null; detail: string | null }[];
}

export function AdminReconciliation() {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['admin', 'reconciliation'], queryFn: async () => (await api.get<Recon>('/admin/reconciliation')).data });
  const [err, setErr] = useState('');
  const download = async () => {
    try {
      const res = await api.get('/admin/reconciliation.csv', { responseType: 'blob' }); // needs the auth header -> blob
      const url = URL.createObjectURL(res.data);
      const a = Object.assign(document.createElement('a'), { href: url, download: `reconciliation-${new Date().toISOString().slice(0, 10)}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setErr(errorMessage(e, t)); }
  };
  const sums = ['verified_payments', 'payouts_paid', 'refunds_paid', 'expected_escrow', 'escrow_balance'] as const;
  return (
    <div>
      <PageHeader title={t('admin.recon.title')} sub={query.data && dateFmt(query.data.generated_at)} actions={<Button variant="secondary" onClick={download}>{t('admin.recon.export')}</Button>} />
      {err && <Alert tone="danger">{err}</Alert>}
      <QueryState query={query} loading={<Loading rows={5} className="h-20" />}>
        {(r) => (
          <div className="space-y-6">
            <Alert tone={r.ok ? 'success' : 'danger'}>{t(r.ok ? 'admin.recon.ok' : 'admin.recon.bad')}</Alert>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">{sums.map((k) => <div key={k} className={`card p-4 ${k === 'escrow_balance' && r.escrow_balance !== r.expected_escrow ? 'ring-2 ring-danger' : ''}`}><dt className="text-xs text-muted-fg">{t(`admin.recon.${k}`)}</dt><dd className="text-xl font-bold tabular-nums">{taka(r[k])}</dd></div>)}</dl>
            <section><h2 className="mb-3 font-semibold">{t('admin.recon.byKind')}</h2>
              <DataTable label={t('admin.recon.byKind')} actionsLabel={t('common.actions')} rows={Object.entries(r.balances_by_kind)} rowKey={([k]) => k}
                columns={[{ header: t('common.name'), cell: ([k]) => t(`admin.account.${k}`, { defaultValue: k }) }, { header: t('admin.balance'), numeric: true, cell: ([, v]) => <b className={Number(v) < 0 ? 'text-danger' : ''}>{taka(v)}</b> }]} />
            </section>
            {!!r.issues.length && <section><h2 className="mb-3 font-semibold text-danger">{t('admin.recon.issues')}</h2>
              <DataTable label={t('admin.recon.issues')} actionsLabel={t('common.actions')} rows={r.issues} rowKey={(i) => `${i.code}-${i.ref}-${i.detail}`} rowClass={() => 'bg-danger/10'}
                columns={[{ header: t('admin.recon.code'), cell: (i) => <span className="font-mono text-xs">{i.code}</span> }, { header: t('admin.recon.ref'), cell: (i) => <span className="break-all font-mono text-xs">{i.ref ?? '—'}</span> }, { header: t('common.details'), cell: (i) => <span className="text-xs">{i.detail ?? ''}</span> }]} />
            </section>}
          </div>
        )}
      </QueryState>
    </div>
  );
}

// ------------------------------------------------------------ Orders / users
export function AdminOrders() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const query = useAdminList<Order>('orders', '/admin/orders', { status: status || undefined });
  const statuses = ['placed', 'awaiting_courier_selection', 'awaiting_fee_payment', 'fee_verifying', 'courier_assigned', 'out_for_delivery', 'delivered', 'completed', 'disputed', 'cancelled', 'refunded'];
  const act = useAct();
  const [refundFor, setRefundFor] = useState<Order | null>(null);
  return (
    <div>
      <PageHeader title={t('admin.orders')} actions={<Select className="!w-56" aria-label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t('common.all')}</option>{statuses.map((s) => <option key={s} value={s}>{t(`order.status.${s}`)}</option>)}</Select>} />
      {act.err && <Alert tone="danger">{act.err}</Alert>}
      <AdminTable query={query} empty={t('order.empty')} label={t('admin.orders')} rowKey={(o) => o.id} find={(o) => o.order_no}
        emptyAction={status ? <Button variant="secondary" onClick={() => setStatus('')}>{t('admin.showAll')}</Button> : undefined}
        columns={[
          { header: t('order.number'), nowrap: true, cell: (o) => <span className="font-mono">{o.order_no}</span> },
          { header: t('common.amount'), numeric: true, cell: (o) => taka(Number(o.items_total) + Number(o.delivery_fee)) },
          { header: t('common.status'), cell: (o) => <OrderStatusBadge status={o.status} /> },
          { header: t('common.date'), nowrap: true, cell: (o) => dateFmt(o.created_at) },
        ]}
        actions={(o) => <>{o.status === 'disputed' && <Button size="sm" variant="secondary" onClick={() => act.mutate({ path: `/admin/orders/${o.id}/resolve-dispute`, money: true })}>{t('admin.completeOrder')}</Button>}{['disputed', 'cancelled'].includes(o.status) && !o.released_at && <Button size="sm" variant="danger" onClick={() => setRefundFor(o)}>{t('admin.proposeRefund')}</Button>}</>} />
      {refundFor && <RefundProposal o={refundFor} onClose={() => setRefundFor(null)} />}
    </div>
  );
}

interface UserRow { id: string; full_name: string; email: string; phone: string; status: string; account_type: string }
export function AdminUsers() {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const query = useAdminList<UserRow>('users', '/admin/users', { q: search || undefined });
  const act = useAct();
  const [blocking, setBlocking] = useState<UserRow | null>(null);
  const [verifying, setVerifying] = useState<UserRow | null>(null);
  return (
    <div>
      <PageHeader title={t('admin.usersTitle')} actions={<Input type="search" data-shortcut="search" className="!w-72 max-w-full" aria-label={t('admin.searchUsers')} placeholder={t('admin.searchUsers')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur(); }} />} />
      {act.err && !blocking && <Alert tone="danger">{act.err}</Alert>}
      <AdminTable query={query} empty={t('common.noResults')} label={t('admin.usersTitle')} rowKey={(u) => u.id}
        emptyAction={q ? <Button variant="secondary" onClick={() => setQ('')}>{t('listing.clear')}</Button> : undefined}
        columns={[
          { header: t('common.name'), cell: (u) => <><span className="font-medium">{u.full_name}</span><span className="flex flex-wrap gap-1 pt-1"><Badge tone="primary">{t(`role.${u.account_type}`)}</Badge></span></> },
          { header: t('auth.email'), cell: (u) => <span className="break-all">{u.email}</span> },
          { header: t('auth.phone'), nowrap: true, cell: (u) => u.phone },
          { header: t('common.status'), cell: (u) => <Badge tone={u.status === 'active' ? 'success' : u.status === 'blocked' || u.status === 'closed' ? 'danger' : 'warn'}>{t(`account.${u.status}`)}</Badge> },
        ]}
        actions={(u) => <>
          <Button size="sm" variant="secondary" onClick={() => setVerifying(u)}>{t('admin.verification.open')}</Button>
          {u.status === 'blocked' || u.status === 'suspended' ? <Button size="sm" variant="secondary" onClick={() => act.mutate({ path: `/admin/users/${u.id}/unblock` })}>{t('admin.unblock')}</Button>
          : u.status === 'closed' ? <Button size="sm" variant="secondary" onClick={() => act.mutate({ path: `/admin/users/${u.id}/reopen` })}>{t('admin.reopen')}</Button>
          : <Button size="sm" variant="danger" onClick={() => { act.reset(); setBlocking(u); }}>{t('admin.block')}</Button>}
        </>} />
      {verifying && <UserVerification u={verifying} onClose={() => setVerifying(null)} />}
      {blocking && <ReasonModal title={t('admin.blockUser')} busy={act.isPending} error={act.err} onClose={() => setBlocking(null)}
        onSubmit={(reason) => act.mutate({ path: `/admin/users/${blocking.id}/block`, body: { reason, status: 'blocked' } }, { onSuccess: () => setBlocking(null) })}><p className="font-medium">{blocking.full_name}</p></ReasonModal>}
    </div>
  );
}

// --------------------------------------------- A user's ways of verifying
interface AdminMethod { key: string; enrolled_at: string | null; last_used_at: string | null; disabled_at: string | null }
interface AdminVerification { verified_via: string | null; email_verified_at: string | null; methods: AdminMethod[] }

/** What the user has set up (dates only, never a secret) and the reset: a reason plus the admin's own code. */
function UserVerification({ u, onClose }: { u: UserRow; onClose: () => void }) {
  const { t } = useTranslation();
  const myId = useAuth((s) => s.me?.id);
  const d = useQuery({ queryKey: ['admin', 'verification', u.id], queryFn: async () => (await api.get<AdminVerification>(`/admin/users/${u.id}/verification`)).data });
  const act = useAct();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [doneStatus, setDoneStatus] = useState('');
  const method = (key: string) => t(`verify.methods.${key}.title`, { defaultValue: key });
  // the server refuses both too (cannot_reset_self / cannot_reset_admin): say so before anyone types a code
  const refusal = u.id === myId ? t('errors.cannot_reset_self') : u.account_type === 'admin' ? t('errors.cannot_reset_admin') : '';
  const ready = reason.trim().length >= 3 && code.length === 6;
  const reset = () => act.mutate({ path: `/admin/users/${u.id}/verification/reset`, body: { reason: reason.trim(), totp_code: code } }, {
    onSuccess: (r: { status: string }) => { setDoneStatus(r.status); setAsking(false); setReason(''); setCode(''); },
    onError: () => setCode(''),
  });
  return (
    <Modal open wide onClose={onClose} title={t('admin.verification.title', { name: u.full_name })}>
      {!d.data ? (d.isError ? <ErrorState error={d.error} onRetry={() => void d.refetch()} /> : <Skeleton className="h-32" />) : (
        <div className="space-y-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-fg">{t('admin.verification.via')}</dt><dd className="font-medium">{d.data.verified_via ? method(d.data.verified_via) : '—'}</dd></div>
            <div><dt className="text-muted-fg">{t('admin.verification.email')}</dt><dd className="font-medium">{d.data.email_verified_at ? dateFmt(d.data.email_verified_at) : t('admin.verification.emailNo')}</dd></div>
          </dl>
          {d.data.methods.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {d.data.methods.map((m) => (
                <li key={m.key} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <span className="font-medium">{method(m.key)}</span>
                  <span className="text-xs text-muted-fg">
                    {m.disabled_at ? <Badge tone="danger">{t('admin.verification.removedOn', { date: dateFmt(m.disabled_at) })}</Badge>
                      : <>{m.enrolled_at && t('security.addedOn', { date: dateFmt(m.enrolled_at) })} · {m.last_used_at ? t('security.lastUsed', { date: dateFmt(m.last_used_at) }) : t('security.neverUsed')}</>}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-fg">{t('admin.verification.none')}</p>}
          {doneStatus && <Alert tone="success">{t('admin.verification.resetDone', { status: t(`account.${doneStatus}`, { defaultValue: doneStatus }) })}</Alert>}
          <div className="space-y-3 border-t border-border pt-4">
            <p className="text-sm text-muted-fg">{t('admin.verification.resetHelp')}</p>
            {refusal ? <p className="text-sm text-muted-fg">{refusal}</p>
              : !asking ? <Button variant="danger" onClick={() => { act.reset(); setAsking(true); }}>{t('admin.verification.reset')}</Button>
              : (
                <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) reset(); }}>
                  <Alert tone="warn">{t('admin.verification.resetWarn')}</Alert>
                  <Field label={t('common.reason')} hint={t('admin.reasonHint')}><Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                  <OtpInput value={code} onChange={setCode} label={t('admin.yourCode')} disabled={act.isPending} />
                  {act.err && <Alert tone="danger">{act.err}</Alert>}
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="danger" loading={act.isPending} disabled={!ready}>{t('admin.verification.resetConfirm')}</Button>
                    <Button type="button" variant="ghost" onClick={() => setAsking(false)}>{t('common.cancel')}</Button>
                  </div>
                </form>
              )}
          </div>
        </div>
      )}
    </Modal>
  );
}

// -------------------------------------------------------------- Gmail claims
interface ClaimRow {
  id: string; email: string; status: string; ip: string | null; created_at: string; reviewed_at: string | null; reject_reason: string | null;
  target_user_id: string; target_full_name: string; target_status: string; target_created_at: string; target_last_login_at: string | null;
  target_verified_via: string | null; has_open_business: boolean;
}
const CLAIM_STATUSES = ['pending_admin', 'approved', 'rejected'] as const;

/** Someone proved a Gmail address that an unverified account holds. Approving releases it and closes that account. */
export function AdminEmailClaims() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<string>('pending_admin');
  const query = useAdminList<ClaimRow>('email-claims', '/admin/email-claims', { status });
  const act = useAct();
  const [approving, setApproving] = useState<ClaimRow | null>(null);
  const [rejecting, setRejecting] = useState<ClaimRow | null>(null);
  const [code, setCode] = useState('');  // the admin's authenticator code: approving closes an account (step-up)
  const pending = status === 'pending_admin';
  return (
    <div>
      <PageHeader title={t('admin.claims.title')} sub={t('admin.claims.sub')} actions={
        <Field label={t('common.status')}><Select value={status} onChange={(e) => setStatus(e.target.value)}>{CLAIM_STATUSES.map((s) => <option key={s} value={s}>{t(`admin.claims.status.${s}`)}</option>)}</Select></Field>
      } />
      {act.err && !approving && !rejecting && <Alert tone="danger">{act.err}</Alert>}
      <AdminTable query={query} empty={t('admin.claims.empty')} label={t('admin.claims.title')} rowKey={(c) => c.id} find={(c) => `${c.email} ${c.target_full_name}`}
        columns={[
          { header: t('admin.claims.holder'), cell: (c) => <><span className="font-medium">{c.target_full_name}</span>{c.has_open_business && <span className="block pt-1"><Badge tone="warn">{t('admin.claims.openBusiness')}</Badge></span>}</> },
          { header: t('auth.email'), cell: (c) => <span className="break-all font-mono text-xs">{c.email}</span> },
          { header: t('common.status'), cell: (c) => <Badge tone={c.target_status === 'active' ? 'success' : 'warn'}>{t(`account.${c.target_status}`, { defaultValue: c.target_status })}</Badge> },
          { header: t('admin.accountAge'), nowrap: true, cell: (c) => dateFmt(c.target_created_at) },
          { header: t('common.date'), nowrap: true, cell: (c) => <>{dateFmt(c.created_at)}{c.reject_reason && <span className="block text-xs text-muted-fg">{c.reject_reason}</span>}</> },
        ]}
        actions={(c) => (pending ? <>
          <Button size="sm" disabled={c.has_open_business} title={c.has_open_business ? t('errors.claim_target_has_open_business') : undefined} onClick={() => { act.reset(); setCode(''); setApproving(c); }}>{t('common.approve')}</Button>
          <Button size="sm" variant="danger" onClick={() => { act.reset(); setRejecting(c); }}>{t('common.reject')}</Button>
        </> : null)} />
      {approving && (
        <Modal open onClose={() => setApproving(null)} title={t('admin.claims.approveTitle')}>
          <div className="space-y-3">
            <p className="font-medium">{approving.target_full_name} · <span className="font-mono text-sm">{approving.email}</span></p>
            <Alert tone="warn">{t('admin.claims.approveWarn')}</Alert>
            <OtpInput value={code} onChange={setCode} label={t('admin.yourCode')} disabled={act.isPending} />
            {act.err && <Alert tone="danger">{act.err}</Alert>}
            <Button variant="danger" className="w-full" loading={act.isPending} disabled={code.length !== 6}
              onClick={() => act.mutate({ path: `/admin/email-claims/${approving.id}/approve`, body: { totp_code: code } }, { onSuccess: () => { setApproving(null); setCode(''); }, onError: () => setCode('') })}>{t('admin.claims.approveConfirm')}</Button>
          </div>
        </Modal>
      )}
      {rejecting && <ReasonModal title={t('admin.claims.reject')} busy={act.isPending} error={act.err} onClose={() => setRejecting(null)}
        onSubmit={(reason) => act.mutate({ path: `/admin/email-claims/${rejecting.id}/reject`, body: { reason } }, { onSuccess: () => setRejecting(null) })}>
        <p className="font-medium">{rejecting.target_full_name} · <span className="font-mono text-sm">{rejecting.email}</span></p>
      </ReasonModal>}
    </div>
  );
}

// ------------------------------------------------------ Reports / rules / audit / admins
/** The messages a report points at. They are encrypted: the admin gives a reason first, and the opening is audited. */
interface ReportedMessage {
  id: string; seq: number; sender_name: string | null; from_admin: boolean; body: string; deleted: boolean; attachment_count: number; created_at: string; edited_at: string | null;
  is_system: boolean; revisions: { revision: number; body: string }[];
}
function ReportedMessages({ reportId, onClose }: { reportId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [opened, setOpened] = useState<string | null>(null);
  const ok = reason.trim().length >= 3;
  const q = useQuery({
    queryKey: ['admin', 'reported-messages', reportId, opened],
    enabled: !!opened,
    gcTime: 0, // decrypted text is not kept around
    queryFn: async () => (await api.get<ReportedMessage[]>(`/admin/reports/${reportId}/messages`, { params: { reason: opened } })).data,
  });
  return (
    <Modal open onClose={onClose} title={t('chat.viewMessage')} wide>
      {!opened ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ok) setOpened(reason.trim()); }}>
          <p className="text-sm text-muted-fg">{t('admin.reported.help')}</p>
          <Field label={t('admin.reported.reason')} hint={t('admin.reported.reasonHint')}><Input autoFocus value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
          <Button type="submit" className="w-full" disabled={!ok}>{t('admin.reported.open')}</Button>
        </form>
      ) : !q.data ? (q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : <Skeleton className="h-24" />) : (
        <ul className="space-y-3">
          {q.data.map((m) => (
            <li key={m.id} className="space-y-2">
              <p className="text-sm text-muted-fg">{m.from_admin ? t('chat.adminName') : m.sender_name ?? '—'} · {dateFmt(m.created_at)}{m.edited_at && ` · ${t('chat.edited')}`}</p>
              {m.deleted ? <p className="rounded-xl bg-muted p-3 text-sm italic">{t('chat.removed')}</p> : m.body && <p className="whitespace-pre-wrap break-words rounded-xl bg-muted p-3 text-sm">{m.body}</p>}
              {m.revisions.map((r) => <p key={r.revision} className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-xs text-muted-fg">{t('admin.reported.editedFrom', { text: r.body })}</p>)}
              {Array.from({ length: m.attachment_count }, (_, i) => <PrivateImage key={i} path={`/admin/reports/${reportId}/messages/${m.id}/attachments/${i}?reason=${encodeURIComponent(opened)}`} alt={t('chat.photo')} className="max-h-96 rounded-lg" />)}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

interface ReportRow { id: string; target_type: string; target_id: string; reason: string; details: string | null; created_at: string }
export { AdminSupport } from '@/features/messenger/AdminSupport';

export function AdminReports() {
  const { t } = useTranslation();
  const query = useAdminList<ReportRow>('reports', '/admin/reports');
  const act = useAct();
  const [viewing, setViewing] = useState<string | null>(null);
  const reason = (r: string) => t(`chat.reasons.${r}`, { defaultValue: r });
  return (
    <div>
      <PageHeader title={t('nav.reports')} />
      {viewing && <ReportedMessages reportId={viewing} onClose={() => setViewing(null)} />}
      {act.err && <Alert tone="danger">{act.err}</Alert>}
      <AdminTable query={query} empty={t('admin.empty.reports')} label={t('nav.reports')} rowKey={(r) => r.id} onOpen={(r) => r.target_type === 'message' && setViewing(r.id)} find={(r) => `${r.reason} ${r.details ?? ''} ${r.target_type}`}
        columns={[
          { header: t('admin.target'), cell: (r) => <><Badge>{t(`admin.targetType.${r.target_type}`, { defaultValue: r.target_type })}</Badge> <span className="font-mono text-xs">{r.target_id.slice(0, 8)}</span></> },
          { header: t('common.reason'), cell: (r) => <>{reason(r.reason)}{r.details && <span className="block text-xs text-muted-fg">{r.details}</span>}</> },
          { header: t('common.date'), nowrap: true, cell: (r) => dateFmt(r.created_at) },
        ]}
        actions={(r) => <>{r.target_type === 'message' && <Button size="sm" variant="ghost" onClick={() => setViewing(r.id)}>{t('chat.viewMessage')}</Button>}<Button size="sm" onClick={() => act.mutate({ path: `/admin/reports/${r.id}/resolve`, body: { status: 'resolved', action_taken: 'reviewed' } })}>{t('admin.resolve')}</Button><Button size="sm" variant="secondary" onClick={() => act.mutate({ path: `/admin/reports/${r.id}/resolve`, body: { status: 'dismissed' } })}>{t('admin.dismiss')}</Button></>} />
    </div>
  );
}

function DisputeDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const act = useAct();
  const d = useQuery({ queryKey: ['admin', 'contract', id], queryFn: async () => (await api.get<ContractWorkspace>(`/admin/contracts/${id}`)).data });
  const w = d.data;
  const resolve = (outcome: string) => act.mutate({ path: `/admin/contracts/${id}/resolve`, body: { outcome, note: note.trim() } }, { onSuccess: onClose });
  return (
    <Modal open wide onClose={onClose} title={w?.title ?? t('nav.disputes')}>
      {!w ? (d.isError ? <ErrorState error={d.error} onRetry={() => void d.refetch()} /> : <Skeleton className="h-40" />) : (
        <div className="space-y-4">
          <p className="text-sm">{t('contract.clientIs', { name: w.client_name })} · {t('contract.freelancerIs', { name: w.freelancer_name })}</p>
          {w.dispute && <Alert tone="danger"><p className="font-semibold">{t('contract.openedBy', { name: w.dispute.opened_by === 'client' ? w.client_name : w.freelancer_name })} · {dateFmt(w.dispute.opened_at)}</p><p className="whitespace-pre-line break-words">{w.dispute.reason}</p></Alert>}
          <Totals w={w} />
          <ul className="space-y-3">{w.milestone_list.map((m) => <li key={m.id} className="card space-y-2 p-3"><MilestoneBody m={m} base={`/admin/contracts/${w.id}`} /></li>)}</ul>
          <Timeline w={w} />
          {w.status === 'disputed' && (
            <div className="space-y-3 border-t border-border pt-4">
              <Field label={t('contract.adminNote')} hint={t('contract.resolveHelp')}><Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              {act.err && <Alert tone="danger">{act.err}</Alert>}
              <div className="flex flex-wrap gap-2">
                {(['resume', 'complete', 'cancel'] as const).map((o) => <Button key={o} size="sm" variant={o === 'cancel' ? 'danger' : o === 'resume' ? 'secondary' : 'primary'} loading={act.isPending} disabled={note.trim().length < 3} onClick={() => resolve(o)}>{t(`contract.resolve.${o}`)}</Button>)}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function AdminContracts() {
  const { t } = useTranslation();
  const query = useAdminList<ContractSummary>('contracts', '/admin/contracts/disputed');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <PageHeader title={t('nav.disputes')} sub={t('contract.disputesSub')} />
      {open && <DisputeDetail id={open} onClose={() => setOpen(null)} />}
      <AdminTable query={query} empty={t('admin.empty.disputes')} label={t('nav.disputes')} rowKey={(c) => c.id} onOpen={(c) => setOpen(c.id)} find={(c) => `${c.title} ${c.client_name} ${c.freelancer_name}`}
        columns={[
          { header: t('listing.title'), cell: (c) => <><span className="font-medium">{c.title}</span> <ContractStatusBadge status={c.status} /></> },
          { header: t('contract.parties'), cell: (c) => `${c.client_name} → ${c.freelancer_name}` },
          { header: t('contract.milestones'), cell: (c) => <MilestoneCounts counts={c.milestones} /> },
        ]}
        actions={(c) => <Button size="sm" onClick={() => setOpen(c.id)}>{t('common.view')}</Button>} />
    </div>
  );
}

export function AdminRules() {
  const { t } = useTranslation();
  const act = useAct();
  const empty = { title_en: '', title_bn: '', body_en: '', body_bn: '' };
  const [f, setF] = useState(empty);
  const ready = f.title_en.trim() && f.title_bn.trim() && f.body_en.trim() && f.body_bn.trim();
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('delivery.rulesTitle')} sub={t('admin.rulesHelp')} />
      <form className="card space-y-4 p-4 sm:p-6" onSubmit={(e) => { e.preventDefault(); if (ready) act.mutate({ path: '/admin/delivery-rules', body: f }, { onSuccess: () => setF(empty) }); }}>
        <div className="grid gap-4 sm:grid-cols-2"><Field label={t('admin.titleEn')}><Input lang="en" value={f.title_en} onChange={(e) => setF({ ...f, title_en: e.target.value })} /></Field><Field label={t('admin.titleBn')}><Input lang="bn" value={f.title_bn} onChange={(e) => setF({ ...f, title_bn: e.target.value })} /></Field></div>
        <Field label={t('admin.rulesEn')}><Textarea lang="en" rows={6} value={f.body_en} onChange={(e) => setF({ ...f, body_en: e.target.value })} /></Field>
        <Field label={t('admin.rulesBn')}><Textarea lang="bn" rows={6} value={f.body_bn} onChange={(e) => setF({ ...f, body_bn: e.target.value })} /></Field>
        {act.err && <Alert tone="danger">{act.err}</Alert>}
        <Button loading={act.isPending} disabled={!ready}>{t('admin.publishRules')}</Button>
      </form>
    </div>
  );
}

interface AuditRow { id: string; actor_id: string | null; action: string; target: string; ip: string | null; at: string }
export function AdminAudit() {
  const { t } = useTranslation();
  const query = useAdminList<AuditRow>('audit', '/admin/audit-logs', { limit: 200 });
  const action = (a: string) => t(`auditAction.${a}`, { defaultValue: a });
  return (
    <div>
      <PageHeader title={t('nav.audit')} />
      <AdminTable query={query} empty={t('admin.empty.audit')} label={t('nav.audit')} rowKey={(a) => a.id} find={(a) => `${action(a.action)} ${a.action} ${a.target} ${a.ip ?? ''}`} emptyAction={<LinkButton to="/admin" variant="secondary">{t('nav.dashboard')}</LinkButton>}
        columns={[
          { header: t('admin.action'), cell: (a) => <span title={a.action}>{action(a.action)}</span> },
          { header: t('common.date'), nowrap: true, cell: (a) => dateFmt(a.at) },
          { header: t('admin.target'), cell: (a) => <span className="break-all font-mono text-xs">{a.target}</span> },
          { header: t('security.ip'), cell: (a) => <span className="text-xs">{a.ip ?? '—'}</span> },
        ]} />
    </div>
  );
}

export function AdminCreateAdmin() {
  const { t } = useTranslation();
  const [f, setF] = useState({ full_name: '', email: '', phone: '', totp_code: '' });
  const [pw, setPw] = useState('');
  const act = useAct();
  const ready = f.full_name && f.email && f.phone && f.totp_code.length === 6;
  return (
    <div className="max-w-xl">
      <PageHeader title={t('admin.createAdmin')} sub={t('admin.createAdminHelp')} />
      {pw ? <Alert tone="success" action={<Button size="sm" variant="secondary" onClick={() => setPw('')}>{t('common.close')}</Button>}><b>{t('admin.tempPassword')}:</b> <code className="select-all break-all">{pw}</code></Alert> : (
        <form className="card space-y-4 p-4 sm:p-6" onSubmit={(e) => { e.preventDefault(); if (ready) act.mutate({ path: '/admin/admins', body: f }, { onSuccess: (d: { temporary_password: string }) => { setPw(d.temporary_password); setF({ full_name: '', email: '', phone: '', totp_code: '' }); } }); }}>
          <Field label={t('auth.fullName')}><Input autoComplete="off" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
          <Field label={t('auth.email')}><Input type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label={t('auth.phone')}><Input type="tel" autoComplete="off" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label={t('admin.yourCode')}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.totp_code} onChange={(e) => setF({ ...f, totp_code: e.target.value })} /></Field>
          {act.err && <Alert tone="danger">{act.err}</Alert>}
          <Button loading={act.isPending} disabled={!ready}>{t('admin.createAdmin')}</Button>
        </form>
      )}
    </div>
  );
}
