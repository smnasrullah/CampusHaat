/**
 * One account per type (docs/03 "Account types"): the Join chooser, the sign-up and sign-in page of each type, and the
 * onboarding screen a delivery / shop account sees until its NID and the admin's approval are through.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { BadgeCheck, Check, Clock, GraduationCap, LogOut, ShieldCheck, Store, Truck, X } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Field, Input, LinkButton, Loading } from '@/components/ui';
import { dateFmt } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { withNext } from '@/lib/safeNext';
import { loadMe } from '@/lib/session';
import { doLogout } from '@/layouts/shell/account';
import { HOME, LOGIN_PATH, REGISTER_PATH, needsOnboarding, useAuth, type AccountType } from '@/store/auth';
import { LoginPage, RegisterPage, type JoinType } from './AuthPages';

export const UserLogin = () => <LoginPage type="user" />;
export const DeliveryLogin = () => <LoginPage type="delivery" />;
export const ShopLogin = () => <LoginPage type="shop" />;
export const AdminLogin = () => <LoginPage type="admin" />;
export const UserRegister = () => <RegisterPage type="user" />;
export const DeliveryRegister = () => <RegisterPage type="delivery" />;
export const ShopRegister = () => <RegisterPage type="shop" />;

const ICON: Record<JoinType, typeof Truck> = { user: GraduationCap, delivery: Truck, shop: Store };

// ------------------------------------------------------------------- Join
/**
 * Three stall signs, each in its own account type's skin (index.css [data-skin]): the marketplace green of students
 * and teachers, the courier's orange, the shop's indigo. They rise once, one after the other (not with reduced motion).
 */
export function JoinPage() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const next = useSearchParams()[0].get('next'); // a guest sent here from a gate goes back there after signing up
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">{t('join.title')}</h1>
        <p className="mt-2 text-muted-fg">{t('join.sub')}</p>
      </div>
      {me && <Alert tone="primary">{t('join.signedInNote', { type: t(`role.${me.account_type}`) })}</Alert>}
      <ul className="space-y-4">
        {(['user', 'delivery', 'shop'] as const).map((k, i) => {
          const Icon = ICON[k];
          return (
            <li key={k} data-skin={k} className="anim-rise" style={{ animationDelay: `${i * 90}ms`, animationFillMode: 'backwards' }}>
              <article className="card awning overflow-hidden" aria-labelledby={`join-${k}`}>
                <div className="flex gap-4 p-5">
                  <span className="grid h-14 w-14 shrink-0 place-items-center rounded-ui-lg bg-primary-soft text-primary" aria-hidden><Icon className="h-7 w-7" /></span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <h2 id={`join-${k}`} className="text-xl font-bold leading-snug">{t(`join.${k}.title`)}</h2>
                    <p className="text-sm text-muted-fg">{t(`join.${k}.text`)}</p>
                    <p className="text-sm">{t(`join.${k}.needs`)}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
                  <LinkButton to={withNext(REGISTER_PATH[k], next)}>{t(`join.${k}.cta`)}</LinkButton>
                  <Link to={withNext(LOGIN_PATH[k], next)} className="link inline-block py-1 text-sm">{t('join.haveOne')}</Link>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-muted-fg">{t('join.separate')}</p>
    </div>
  );
}

// ------------------------------------------------------------- Onboarding
interface KycStatus { account_status: string; kyc_status: string | null; reject_reason: string | null; deadline: string | null; approval_reason: string | null }
interface NidForm { nid_number: string; name_on_nid: string; date_of_birth: string; front: FileList; back: FileList; selfie: FileList }

/** The NID form (private images, admin-only). */
function NidUpload({ deadline }: { deadline: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { errors } } = useForm<NidForm>();
  const send = useMutation({
    mutationFn: async (v: NidForm) => {
      const fd = new FormData();
      fd.set('nid_number', v.nid_number); fd.set('name_on_nid', v.name_on_nid); fd.set('date_of_birth', v.date_of_birth);
      fd.set('front', v.front[0]); fd.set('back', v.back[0]);
      if (v.selfie?.[0]) fd.set('selfie', v.selfie[0]);
      return api.post('/kyc', fd, { timeout: 120_000 });
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['kyc'] }); await loadMe(); },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  const file = (name: 'front' | 'back' | 'selfie', required: boolean) => (
    <Field label={t(`kyc.${name}`)} error={errors[name] && t('common.required')}><Input type="file" accept="image/jpeg,image/png,image/webp" aria-required={required} {...register(name, { required })} /></Field>
  );
  return (
    <form onSubmit={handleSubmit((v) => { setErr(''); send.mutate(v); })} className="mt-3 space-y-4" noValidate>
      {deadline && <Alert>{t('kyc.deadline', { date: dateFmt(deadline) })}</Alert>}
      <Field label={t('kyc.nid')} error={errors.nid_number && t('common.required')}><Input inputMode="numeric" autoComplete="off" {...register('nid_number', { required: true })} /></Field>
      <Field label={t('kyc.nameOnNid')} error={errors.name_on_nid && t('common.required')}><Input {...register('name_on_nid', { required: true })} /></Field>
      <Field label={t('kyc.dob')} error={errors.date_of_birth && t('common.required')}><Input type="date" {...register('date_of_birth', { required: true })} /></Field>
      {file('front', true)}
      {file('back', true)}
      {file('selfie', false)}
      <p className="flex items-center gap-2 text-xs text-muted-fg"><BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />{t('kyc.privacy')}</p>
      {err && <Alert tone="danger">{err}</Alert>}
      <Button size="lg" className="w-full" loading={send.isPending}>{t('kyc.send')}</Button>
    </form>
  );
}

type StepState = 'done' | 'now' | 'waiting' | 'blocked' | 'later';
const MARK: Record<StepState, typeof Check> = { done: Check, now: Clock, waiting: Clock, blocked: X, later: Clock };

function Step({ n, state, title, children }: { n: number; state: StepState; title: string; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const Mark = MARK[state];
  return (
    <li className="relative flex gap-4 pb-6 last:pb-0" aria-current={state === 'now' ? 'step' : undefined}>
      <span aria-hidden className={clsx(
        'z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 text-sm font-bold',
        state === 'done' && 'border-success bg-success text-success-fg',
        (state === 'now' || state === 'waiting') && 'border-primary bg-primary-soft text-primary',
        state === 'blocked' && 'border-danger bg-danger text-danger-fg',
        state === 'later' && 'border-border bg-card text-muted-fg',
      )}>{state === 'later' ? n : <Mark className="h-4 w-4" />}</span>
      <div className="min-w-0 flex-1 pt-1">
        <h2 className="font-semibold">{title} <span className="sr-only">({t(`onboarding.state.${state}`)})</span></h2>
        {children}
      </div>
    </li>
  );
}

/** Delivery / shop: account verified -> NID -> admin approval (-> rules, for couriers) -> console. */
/** A shop the admin stopped can still finish the orders it had accepted. */
function OrdersToFinish() {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['shop', 'queue'], queryFn: async () => (await api.get<{ orders: { id: string; order_no: string; status: string }[] }>('/shop/queue')).data });
  const accepted = (query.data?.orders ?? []).filter((o) => o.status !== 'placed');
  if (!accepted.length) return null;
  return (
    <Alert>
      {t('onboarding.finishOrders')}
      <span className="mt-2 flex flex-wrap gap-2">{accepted.map((o) => <Link key={o.id} to={`/shop/orders/${o.id}`} className="chip font-mono">{o.order_no}</Link>)}</span>
    </Alert>
  );
}

export function OnboardingPage() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const kyc = useQuery({ queryKey: ['kyc'], queryFn: async () => (await api.get<KycStatus>('/kyc/status')).data, refetchInterval: 60_000 });
  if (!me) return null;
  const type = me.account_type as Exclude<AccountType, 'user' | 'admin'>;
  if (!needsOnboarding(me)) return <Navigate to={HOME[type]} replace />;
  if (kyc.isPending) return <Loading rows={3} className="h-20" />;
  if (kyc.isError) return <Alert tone="danger">{errorMessage(kyc.error, t)}</Alert>;
  const k = kyc.data;
  const first = type === 'delivery' ? 2 : 1;
  // a rejection closes the account, so whoever reads this with a rejected NID was reopened: they may send it again
  const nid: StepState = me.status === 'active' ? 'done' : k.kyc_status === 'submitted' ? 'waiting' : 'now';
  const approval: StepState = nid !== 'done' ? 'later'
    : me.approval_status === 'approved' ? 'done' : me.approval_status === 'pending' ? 'waiting' : 'blocked';
  return (
    <div className="space-y-6" data-skin={type}>
      <div>
        <h1 className="text-3xl font-bold">{t(`onboarding.${type}.title`)}</h1>
        <p className="mt-2 text-muted-fg">{t(`onboarding.${type}.sub`)}</p>
      </div>
      <ol className="relative before:absolute before:bottom-4 before:left-[1.0625rem] before:top-4 before:w-0.5 before:bg-border">
        {type === 'delivery' && <Step n={1} state="done" title={t('onboarding.registered')} />}
        <Step n={first} state="done" title={t('onboarding.verified')} />
        <Step n={first + 1} state={nid} title={t('onboarding.nid')}>
          {nid === 'now' && k.kyc_status === 'rejected' && <Alert tone="danger">{t('kyc.rejected')}: {k.reject_reason}</Alert>}
          {nid === 'now' && <NidUpload deadline={k.deadline} />}
          {nid === 'waiting' && <p className="text-sm text-muted-fg">{t('onboarding.nidWaiting')}</p>}
        </Step>
        {type === 'delivery' && <Step n={4} state={nid === 'done' ? 'done' : 'later'} title={t('onboarding.nidApproved')} />}
        <Step n={type === 'delivery' ? 5 : 3} state={approval} title={t('onboarding.approval')}>
          {approval === 'waiting' && <p className="text-sm text-muted-fg">{t('onboarding.approvalWaiting')}</p>}
          {approval === 'blocked' && <Alert tone="danger">{t(`onboarding.approval_${me.approval_status}`)}{k.approval_reason && <span className="mt-1 block">{t('onboarding.reason', { reason: k.approval_reason })}</span>}</Alert>}
        </Step>
        {type === 'delivery' && <Step n={6} state="later" title={t('onboarding.rules')}><p className="text-sm text-muted-fg">{t('onboarding.rulesText')}</p></Step>}
      </ol>
      {type === 'shop' && approval === 'blocked' && <OrdersToFinish />}
      <div className="flex flex-wrap gap-3 border-t border-border pt-4">
        <LinkButton to="/app/settings/security" variant="secondary"><ShieldCheck className="h-4 w-4" aria-hidden />{t('nav.security')}</LinkButton>
        <Button variant="ghost" onClick={doLogout}><LogOut className="h-4 w-4" aria-hidden />{t('nav.logout')}</Button>
      </div>
    </div>
  );
}
