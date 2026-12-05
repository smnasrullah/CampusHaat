import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Briefcase, Heart, MessageSquare, Package, PlusCircle, ShoppingCart, Store, Truck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { safeNext } from '@/lib/safeNext';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DistrictSelect } from '@/components/shared';
import { Alert, Badge, Button, Field, Input, LinkButton, Loading, PageHeader, QueryState, Select, Textarea } from '@/components/ui';
import { dateFmt } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { setReduceEffects, useReduceEffects } from '@/lib/effects';
import { useDistricts, useLocalName } from '@/lib/hooks';
import { loadMe } from '@/lib/session';
import { toast } from '@/lib/toast';
import { useAuth } from '@/store/auth';
import { OrdersList } from './OrderPages';

// ------------------------------------------------------------- Dashboard
export function UserDashboard() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const cards = [
    { to: '/app/orders', icon: Package, label: t('nav.orders') }, { to: '/app/sell', icon: PlusCircle, label: t('nav.sell') },
    { to: '/app/cart', icon: ShoppingCart, label: t('nav.cart') }, { to: '/app/wishlist', icon: Heart, label: t('nav.wishlist') },
    { to: '/app/posts', icon: Briefcase, label: t('nav.myPosts') }, { to: '/app/messages', icon: MessageSquare, label: t('nav.messages') },
  ];
  return (
    <div>
      <PageHeader title={t('user.hello', { name: me.full_name.split(' ')[0] })} sub={t('role.user')} />
      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-3">
        {cards.map((c) => <Link key={c.to} to={c.to} className="card card-hover flex min-h-20 items-center gap-3 p-4"><c.icon className="h-6 w-6 shrink-0 text-primary" aria-hidden /><span className="font-semibold">{c.label}</span></Link>)}
      </div>
      {!me.roles.includes('delivery') && !me.roles.includes('shop') && me.status === 'active' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Link to="/app/apply-delivery" className="card card-hover flex items-center gap-4 p-5"><Truck className="h-8 w-8 shrink-0 text-primary" aria-hidden /><span><b className="block">{t('delivery.apply')}</b><span className="text-sm text-muted-fg">{t('delivery.applySub')}</span></span></Link>
          <Link to="/app/apply-shop" className="card card-hover flex items-center gap-4 p-5"><Store className="h-8 w-8 shrink-0 text-primary" aria-hidden /><span><b className="block">{t('shop.apply')}</b><span className="text-sm text-muted-fg">{t('shop.applySub')}</span></span></Link>
        </div>
      )}
    </div>
  );
}

export const UserOrders = () => <OrdersList />;

// ------------------------------------------------------------------- KYC
interface KycForm { nid_number: string; name_on_nid: string; date_of_birth: string; front: FileList; back: FileList; selfie: FileList }
interface KycStatus { account_status: string; kyc_status: string | null; reject_reason: string | null; deadline: string | null }

export function KycPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const next = safeNext(sp.get('next')); // where they were before being asked to verify
  const [err, setErr] = useState('');
  const status = useQuery({ queryKey: ['kyc'], queryFn: async () => (await api.get<KycStatus>('/kyc/status')).data });
  const { register, handleSubmit, formState: { errors } } = useForm<KycForm>();
  const send = useMutation({
    mutationFn: async (v: KycForm) => {
      const fd = new FormData();
      fd.set('nid_number', v.nid_number); fd.set('name_on_nid', v.name_on_nid); fd.set('date_of_birth', v.date_of_birth);
      fd.set('front', v.front[0]); fd.set('back', v.back[0]);
      if (v.selfie?.[0]) fd.set('selfie', v.selfie[0]);
      return api.post('/kyc', fd, { timeout: 120_000 });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['kyc'] });
      await loadMe();
      if (next) { toast.success(t('kyc.submitted')); nav(next); }
    },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  const file = (name: 'front' | 'back' | 'selfie', required: boolean) => (
    <Field label={t(`kyc.${name}`)} error={errors[name] && t('common.required')}><Input type="file" accept="image/jpeg,image/png,image/webp" aria-required={required} {...register(name, { required })} /></Field>
  );
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={t('kyc.title')} sub={t('kyc.sub')} />
      <QueryState query={status} loading={<Loading rows={1} className="h-64" />}>
        {(s) => (
          <>
            {s.account_status === 'active' && <Alert tone="success">{t('kyc.approved')}</Alert>}
            {s.kyc_status === 'submitted' && <Alert tone="primary">{t('kyc.submitted')}</Alert>}
            {s.kyc_status === 'rejected' && <Alert tone="danger">{t('kyc.rejected')}: {s.reject_reason}</Alert>}
            {next && (s.account_status === 'active' || s.kyc_status === 'submitted') && <LinkButton to={next} className="mt-4">{t('guest.goBack')}</LinkButton>}
            {s.account_status === 'pending_kyc' && s.kyc_status !== 'submitted' && (
              <form onSubmit={handleSubmit((v) => { setErr(''); send.mutate(v); })} className="card mt-4 space-y-4 p-4 sm:p-6" noValidate>
                {s.deadline && <Alert>{t('kyc.deadline', { date: dateFmt(s.deadline) })}</Alert>}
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
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}

// --------------------------------------------------------------- Profile
function EffectsSwitch() {
  const { t } = useTranslation();
  const reduced = useReduceEffects();
  return (
    <label className="card flex cursor-pointer items-center justify-between gap-4 p-5">
      <span><span className="block font-semibold">{t('profile.reduceEffects')}</span><span id="effects-hint" className="text-sm text-muted-fg">{t('profile.reduceEffectsHint')}</span></span>
      <input type="checkbox" role="switch" className="h-6 w-6 shrink-0 accent-[hsl(var(--primary))]" aria-describedby="effects-hint" checked={reduced} onChange={(e) => setReduceEffects(e.target.checked)} />
    </label>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { isSubmitting } } = useForm({ defaultValues: { full_name: me.full_name, username: me.username ?? '', bio: me.profile?.bio ?? '', skills: me.profile?.skills.join(', ') ?? '' } });
  const save = async (v: { full_name: string; username: string; bio: string; skills: string }) => {
    setErr('');
    try {
      await api.patch('/me', { full_name: v.full_name, username: v.username.trim().replace(/^@/, '').toLowerCase() || null, bio: v.bio || null, skills: v.skills.split(',').map((s) => s.trim()).filter(Boolean) });
      await loadMe();
      toast.success(t('profile.saved'));
    } catch (x) { setErr(errorMessage(x, t)); }
  };
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader title={t('nav.profile')} />
      <div className="card space-y-1 break-words p-5 text-sm">
        <p>{me.email}</p><p>{me.phone}</p>
        <div className="flex flex-wrap gap-2 pt-2">{me.roles.map((r) => <Badge key={r} tone="primary">{t(`role.${r}`)}</Badge>)}<Badge tone={me.status === 'active' ? 'success' : 'warn'}>{t(`account.${me.status}`)}</Badge></div>
      </div>
      <form onSubmit={handleSubmit(save)} className="card space-y-4 p-5">
        <Field label={t('auth.fullName')}><Input autoComplete="name" {...register('full_name')} /></Field>
        <Field label={t('profile.username')} hint={t('profile.usernameHint')}><Input autoCapitalize="none" autoComplete="off" maxLength={31} {...register('username')} /></Field>
        <Field label={t('profile.bio')}><Textarea maxLength={1000} {...register('bio')} /></Field>
        <Field label={t('profile.skills')}><Input {...register('skills')} /></Field>
        {err && <Alert tone="danger">{err}</Alert>}
        <Button loading={isSubmitting}>{t('common.save')}</Button>
      </form>
      <EffectsSwitch />
    </div>
  );
}

// -------------------------------------------------- Apply: delivery / shop
export function ApplyDeliveryPage() {
  const { t } = useTranslation();
  const { data: districts = [] } = useDistricts();
  const local = useLocalName();
  const [base, setBase] = useState('');
  const [served, setServed] = useState<string[]>([]);
  const [vehicle, setVehicle] = useState('motorbike');
  const [address, setAddress] = useState('');
  const send = useMutation({
    mutationFn: async () => api.post('/delivery/apply', { vehicle, base_area_id: base, address, service_area_ids: served.length ? served : [base] }),
    onSuccess: () => loadMe(),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (base && address.length >= 8) send.mutate(); };
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t('delivery.apply')} sub={t('delivery.applySub')} />
      {send.isSuccess ? <Alert tone="success" action={<LinkButton to="/app" size="sm">{t('nav.dashboard')}</LinkButton>}>{t('delivery.applied')}</Alert> : (
        <form onSubmit={submit} className="card space-y-4 p-4 sm:p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('delivery.vehicle')}><Select value={vehicle} onChange={(e) => setVehicle(e.target.value)}>{['walk', 'bicycle', 'motorbike', 'van'].map((v) => <option key={v} value={v}>{t(`delivery.vehicles.${v}`)}</option>)}</Select></Field>
            <Field label={t('delivery.baseArea')}><DistrictSelect required value={base} onChange={setBase} /></Field>
          </div>
          <Field label={t('delivery.address')} hint={t('delivery.addressHint')}><Textarea rows={2} required minLength={8} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
          <Field label={t('delivery.serviceAreas')} group>
            <div className="flex max-h-56 flex-wrap gap-2 overflow-auto rounded-lg border border-field-border p-3">
              {districts.map((d) => { const on = served.includes(d.id); return <button type="button" key={d.id} className="chip" aria-pressed={on} onClick={() => setServed(on ? served.filter((x) => x !== d.id) : [...served, d.id])}>{local(d)}</button>; })}
            </div>
          </Field>
          {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
          <Button size="lg" className="w-full" loading={send.isPending} disabled={!base || address.length < 8}>{t('common.sendApplication')}</Button>
        </form>
      )}
    </div>
  );
}

export function ApplyShopPage() {
  const { t } = useTranslation();
  const [f, setF] = useState({ name: '', address: '', trade_license: '', description: '' });
  const [area, setArea] = useState('');
  const send = useMutation({ mutationFn: async () => api.post('/shops/apply', { ...f, trade_license: f.trade_license || null, area_id: area }) });
  const ready = !!f.name && f.address.length >= 8 && !!area;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t('shop.apply')} sub={t('shop.applySub')} />
      {send.isSuccess ? <Alert tone="success" action={<LinkButton to="/app" size="sm">{t('nav.dashboard')}</LinkButton>}>{t('shop.applied')}</Alert> : (
        <form onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }} className="card space-y-4 p-4 sm:p-6">
          <Field label={t('shop.name')}><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t('shop.address')}><Textarea rows={2} required minLength={8} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label={t('listing.area')}><DistrictSelect required value={area} onChange={setArea} /></Field>
          <Field label={t('shop.license')} hint={t('common.optional')}><Input value={f.trade_license} onChange={(e) => setF({ ...f, trade_license: e.target.value })} /></Field>
          {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
          <Button size="lg" className="w-full" loading={send.isPending} disabled={!ready}>{t('common.sendApplication')}</Button>
        </form>
      )}
    </div>
  );
}
