import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wallet as WalletIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, EmptyState, Field, Input, LinkButton, Loading, PageHeader, QueryState, Select } from '@/components/ui';
import { StepUpProof, useMyVerification, usableMethods } from '@/components/verification';
import { api, errorMessage, type Wallet } from '@/lib/api';
import { dateFmt, taka } from '@/i18n';

/** The wallet number money is sent to; changed only with a code from one of the person's own ways of verifying. */
export function PayoutAccount({ wallet: w }: { wallet: Wallet }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ method: 'bkash', number: '', totp_code: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // the step-up: only methods this person has set up and that are switched on (totp first)
  const mine = useMyVerification();
  const choices = usableMethods(mine.data);
  const [verifyMethod, setVerifyMethod] = useState('');
  useEffect(() => { if (!choices.includes(verifyMethod) && choices.length) setVerifyMethod(choices[0]); }, [choices, verifyMethod]);
  const save = useMutation({
    // `totp_code` keeps its old name for whichever method is used (docs/09 follow-up)
    mutationFn: async () => (await api.post('/wallet/payout-account', { ...f, verify_method: verifyMethod })).data,
    onSuccess: () => { setMsg({ ok: true, text: t('wallet.saved') }); setEdit(false); setF({ method: 'bkash', number: '', totp_code: '' }); qc.invalidateQueries({ queryKey: ['wallet'] }); },
    onError: (e) => setMsg({ ok: false, text: errorMessage(e, t) }),
  });
  const showForm = edit || !w.payout_account;
  return (
    <div className="card space-y-4 p-5">
      <h2 className="font-semibold">{t('wallet.account')}</h2>
      {msg && <Alert tone={msg.ok ? 'success' : 'danger'}>{msg.text}</Alert>}
      {w.payout_account && !edit && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><Badge tone="primary">{t(`pay.${w.payout_account.method}`)}</Badge> <span className="font-mono">{w.payout_account.number}</span><p className="text-xs text-muted-fg">{dateFmt(w.payout_account.confirmed_at)}</p></div>
          <Button variant="secondary" size="sm" onClick={() => { setMsg(null); setEdit(true); }}>{t('wallet.change')}</Button>
        </div>
      )}
      {!w.payout_account && <Alert tone="primary">{t('wallet.noAccount')}</Alert>}
      {showForm && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('order.method')}><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="bkash">bKash</option><option value="nagad">Nagad</option></Select></Field>
            <Field label={t('wallet.number')}><Input inputMode="tel" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} placeholder="01XXXXXXXXX" /></Field>
          </div>
          <div className="space-y-2">
            <p className="text-sm text-muted-fg">{t('wallet.stepUpHint')}</p>
            {mine.data && verifyMethod && <StepUpProof choices={choices} method={verifyMethod} onMethod={(k) => { setVerifyMethod(k); setF({ ...f, totp_code: '' }); }} code={f.totp_code} onCode={(c) => setF((p) => ({ ...p, totp_code: c }))} disabled={save.isPending} />}
            {mine.data && !choices.length && <p className="text-sm text-danger" role="alert">{t('security.noProof')}</p>}
            {mine.isError && <Alert tone="danger">{errorMessage(mine.error, t)}</Alert>}
          </div>
          <div className="flex gap-2">
            <Button loading={save.isPending} disabled={f.number.length < 11 || f.totp_code.length !== 6} onClick={() => { setMsg(null); save.mutate(); }}>{t('common.save')}</Button>
            {edit && <Button variant="ghost" onClick={() => setEdit(false)}>{t('common.cancel')}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Earnings waiting for the weekly payout, the payout wallet (changed only with a code from one of the person's own
 *  ways of verifying), and history.
 *  Shared by the user console (/app/wallet, sellers) and the delivery console (/delivery/earnings). */
export function WalletPage() {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['wallet'], queryFn: async () => (await api.get<Wallet>('/wallet')).data });
  const w = query.data;
  if (!w) return <QueryState query={query} loading={<Loading rows={3} className="h-28" />}>{() => null}</QueryState>;
  const balances = [
    { label: t('wallet.courierBalance'), value: w.courier_balance },
    { label: t('wallet.sellerBalance'), value: w.seller_balance },
  ].filter((b, i) => i === 0 ? Number(b.value) !== 0 || Number(w.seller_balance) === 0 : Number(b.value) !== 0);
  const owes = Number(w.seller_balance) < 0;
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title={t('wallet.title')} sub={t('wallet.schedule', { amount: taka(w.payout_minimum) })} />
      <div className="grid gap-4 sm:grid-cols-2">
        {balances.map((b) => <div key={b.label} className="card p-5"><p className="text-sm text-muted-fg">{b.label}</p><p className={`text-3xl font-extrabold tabular-nums ${Number(b.value) < 0 ? 'text-danger' : 'text-primary'}`}>{taka(b.value)}</p></div>)}
      </div>
      {owes && <Alert tone="warn">{t('wallet.owes')}</Alert>}

      <PayoutAccount wallet={w} />

      <div>
        <h2 className="mb-3 font-semibold">{t('wallet.history')}</h2>
        {!w.payouts.length ? <EmptyState icon={<WalletIcon className="h-7 w-7" />} title={t('wallet.noHistory')} action={<LinkButton variant="secondary" to={location.pathname.startsWith('/delivery') ? '/delivery/requests' : '/app/sell'}>{t(location.pathname.startsWith('/delivery') ? 'nav.requests' : 'nav.sell')}</LinkButton>} /> : (
          <div className="card divide-y divide-border">
            {w.payouts.map((p) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-4"><div><p className="font-semibold tabular-nums">{taka(p.amount)}</p><p className="font-mono text-xs text-muted-fg">{t(`pay.${p.method}`)} · {p.trx_id} · {dateFmt(p.paid_at)}</p></div>{p.status === 'failed' ? <Badge tone="danger">{t('wallet.payoutFailed')}</Badge> : <Badge tone="success">{t(`admin.payeeKind.${p.payee_kind}`)}</Badge>}</div>)}
          </div>
        )}
      </div>
    </div>
  );
}
