import '@/i18n/later';
import { useState } from 'react';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { InstitutionPicker } from '@/components/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Field, Input, PageHeader, Textarea } from '@/components/ui';
import { AccountTypeBadge } from '@/layouts/shell/account';
import { api, errorMessage } from '@/lib/api';
import { setReduceEffects, useReduceEffects } from '@/lib/effects';
import { loadMe } from '@/lib/session';
import { toast } from '@/lib/toast';
import { useAuth } from '@/store/auth';
import { OrdersList } from './OrderPages';

export { UserDashboard } from './UserDashboard';

export const UserOrders = () => <OrdersList key="buyer" />;
export const UserSales = () => <OrdersList key="seller" as="seller" />;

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
  const student = me.account_type === 'user';
  const [institution, setInstitution] = useState<string | null>(me.profile?.institution_id ?? null);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm({ defaultValues: { full_name: me.full_name, username: me.username ?? '', department: me.profile?.department ?? '', bio: me.profile?.bio ?? '', skills: me.profile?.skills.join(', ') ?? '' } });
  const save = async (v: { full_name: string; username: string; department: string; bio: string; skills: string }) => {
    setErr('');
    try {
      const moved = student && institution && institution !== me.profile?.institution_id ? { institution_id: institution } : {};
      await api.patch('/me', { full_name: v.full_name, username: v.username.trim().replace(/^@/, '').toLowerCase() || null, ...(student ? { department: v.department.trim() || null } : {}), bio: v.bio || null, skills: v.skills.split(',').map((s) => s.trim()).filter(Boolean), ...moved });
      await loadMe();
      toast.success(t('profile.saved'));
    } catch (x) { setErr(errorMessage(x, t)); }
  };
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader title={t('nav.profile')} />
      <div className="card space-y-1 break-words p-5 text-sm">
        <p>{me.email}</p><p>{me.phone}</p>
        <div className="flex flex-wrap gap-2 pt-2"><AccountTypeBadge /><Badge tone={me.status === 'active' ? 'success' : 'warn'}>{t(`account.${me.status}`)}</Badge></div>
      </div>
      <ProfilePhoto />
      <form onSubmit={handleSubmit(save)} className="card space-y-4 p-5">
        <Field label={t('auth.fullName')}><Input autoComplete="name" {...register('full_name')} /></Field>
        <Field label={t('profile.username')} hint={t('profile.usernameHint')}><Input autoCapitalize="none" autoComplete="off" maxLength={31} {...register('username')} /></Field>
        {student && (
          <>
            <Field label={t('profile.university')} hint={t('profile.universityHint')} group><InstitutionPicker value={institution} onChange={setInstitution} aria-label={t('profile.university')} /></Field>
            <Field label={t('profile.department')}><Input maxLength={120} {...register('department')} /></Field>
          </>
        )}
        <Field label={t('profile.bio')}><Textarea maxLength={1000} {...register('bio')} /></Field>
        <Field label={t('profile.skills')}><Input {...register('skills')} /></Field>
        {err && <Alert tone="danger">{err}</Alert>}
        <Button loading={isSubmitting}>{t('common.save')}</Button>
      </form>
      <EffectsSwitch />
    </div>
  );
}
