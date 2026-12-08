/** The shop's profile (/shop/profile) and where its approval stands (/shop/status). What the admin checked with the
 *  application (name, address, district, trade licence) is shown, not edited. */
import '@/i18n/shop';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Flag } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { ReportToAdminDialog } from '@/components/ReportToAdminDialog';
import { Alert, Badge, Button, Field, Input, LinkButton, PageHeader, QueryState, Textarea } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useDistricts } from '@/lib/hooks';
import { toast } from '@/lib/toast';
import { WEEK_FROM_SATURDAY, weekdayName } from '@/lib/weekdays';
import { Step } from '@/pages/auth/Step';
import type { Hours } from '@/pages/public/StorePage';
import { useAuth } from '@/store/auth';

interface Profile {
  name: string; slug: string; description: string | null; address: string; area_id: string | null; has_trade_license: boolean;
  approval_status: 'pending' | 'approved' | 'rejected' | 'suspended'; approval_reason: string | null; opening_hours: Hours | null; accept_within_minutes: number;
}

const useProfile = () => useQuery({ queryKey: ['shop', 'profile'], queryFn: async () => (await api.get<Profile>('/shop/profile')).data });

function Form({ p }: { p: Profile }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [description, setDescription] = useState(p.description ?? '');
  const [shown, setShown] = useState(!!p.opening_hours);
  const [days, setDays] = useState(p.opening_hours?.days ?? []);
  const [open, setOpen] = useState(p.opening_hours?.open ?? '10:00');
  const [close, setClose] = useState(p.opening_hours?.close ?? '20:00');
  const [minutes, setMinutes] = useState(String(p.accept_within_minutes));
  const [tried, setTried] = useState(false);
  const n = Number(minutes);
  const noDay = shown && !days.length;
  const badMinutes = !Number.isInteger(n) || n < 5 || n > 1440;
  const save = useMutation({
    mutationFn: async () => api.patch('/shop/profile', { description, opening_hours: shown ? { days, open, close } : null, accept_within_minutes: n }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['shop'] }); toast.success(t('shop.prof.saved')); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!noDay && !badMinutes && open && close) save.mutate(); };
  const toggle = (day: number) => setDays((d) => (d.includes(day) ? d.filter((x) => x !== day) : [...d, day].sort()));
  return (
    <form onSubmit={submit} noValidate className="card space-y-4 p-4">
      <h2 className="text-base font-semibold">{t('shop.prof.editTitle')}</h2>
      <Field label={t('shop.prof.description')} hint={t('shop.prof.descriptionHint')}><Textarea maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <fieldset className="space-y-3">
        <legend className="sr-only">{t('shop.prof.hours')}</legend>
        <label className="flex min-h-11 items-center gap-3 font-medium"><input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={shown} onChange={(e) => setShown(e.target.checked)} />{t('shop.prof.showHours')}</label>
        {shown && (
          <>
            <div className="flex flex-wrap gap-2">
              {WEEK_FROM_SATURDAY.map((d) => (
                <label key={d} className="chip min-h-11 cursor-pointer gap-2"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={days.includes(d)} onChange={() => toggle(d)} />{weekdayName(d, i18n.language)}</label>
              ))}
            </div>
            {tried && noDay && <p className="text-sm text-danger" role="alert">{t('shop.prof.noDay')}</p>}
            <div className="grid max-w-sm grid-cols-2 gap-3">
              <Field label={t('shop.prof.opens')}><Input type="time" value={open} onChange={(e) => setOpen(e.target.value)} /></Field>
              <Field label={t('shop.prof.closes')}><Input type="time" value={close} onChange={(e) => setClose(e.target.value)} /></Field>
            </div>
          </>
        )}
      </fieldset>
      <div className="max-w-sm">
        <Field label={t('shop.prof.acceptWithin')} hint={t('shop.prof.acceptHint')} error={tried && badMinutes ? t('shop.prof.acceptRange') : undefined}>
          <Input type="number" inputMode="numeric" min={5} max={1440} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
      </div>
      {save.isError && <Alert tone="danger">{errorMessage(save.error, t)}</Alert>}
      <Button loading={save.isPending}>{t('common.save')}</Button>
    </form>
  );
}

export function ShopProfile() {
  const { t, i18n } = useTranslation();
  const me = useAuth((s) => s.me);
  const query = useProfile();
  const districts = useDistricts();
  const [reporting, setReporting] = useState(false);
  if (me && me.status !== 'active') return <Navigate to="/shop/onboarding" replace />;
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={t('shop.prof.title')} />
      <QueryState query={query}>
        {(p) => {
          const district = districts.data?.find((a) => a.id === p.area_id);
          const facts = [
            [t('shop.prof.name'), p.name],
            [t('shop.prof.address'), p.address],
            [t('shop.prof.district'), district ? (i18n.language === 'bn' && district.name_bn) || district.name_en : '—'],
            [t('shop.prof.licence'), t(p.has_trade_license ? 'shop.prof.licenceYes' : 'shop.prof.licenceNo')],
          ];
          return (
            <>
              <section className="card space-y-3 p-4" aria-labelledby="checked-h">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="checked-h" className="text-base font-semibold">{t('shop.prof.checkedTitle')}</h2>
                  <Badge tone={p.approval_status === 'approved' ? 'success' : 'warn'}>{t(`shop.prof.state.${p.approval_status}`)}</Badge>
                </div>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">{facts.map(([k, v]) => <div key={k}><dt className="text-muted-fg">{k}</dt><dd className="break-words font-medium">{v}</dd></div>)}</dl>
                <p className="text-sm text-muted-fg">{t('shop.prof.locked')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setReporting(true)}><Flag className="h-4 w-4" aria-hidden />{t('nav.reportAdmin')}</Button>
                  {p.approval_status === 'approved' && <LinkButton to={`/store/${p.slug}`} size="sm" variant="secondary"><ExternalLink className="h-4 w-4" aria-hidden />{t('shop.prof.publicPage')}</LinkButton>}
                </div>
              </section>
              <Form p={p} />
            </>
          );
        }}
      </QueryState>
      <ReportToAdminDialog open={reporting} onClose={() => setReporting(false)} />
    </div>
  );
}

export function ShopStatus() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const query = useProfile();
  if (me && me.status !== 'active') return <Navigate to="/shop/onboarding" replace />; // the NID step is done there
  return (
    <div className="max-w-xl space-y-4">
      <PageHeader title={t('shop.prof.statusTitle')} />
      <QueryState query={query}>
        {(p) => {
          const approval = p.approval_status === 'approved' ? 'done' : p.approval_status === 'pending' ? 'waiting' : 'blocked';
          return (
            <ol className="card p-5">
              <Step n={1} state="done" title={t('shop.prof.step.verified')} />
              <Step n={2} state="done" title={t('shop.prof.step.nid')} />
              <Step n={3} state={approval} title={t('shop.prof.step.approval')}>
                <p className="text-sm text-muted-fg">{t(`shop.prof.stateText.${p.approval_status}`)}</p>
                {p.approval_reason && <p className="mt-1 text-sm text-danger">{t('onboarding.reason', { reason: p.approval_reason })}</p>}
              </Step>
            </ol>
          );
        }}
      </QueryState>
    </div>
  );
}
