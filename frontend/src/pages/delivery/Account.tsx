/** The courier's own record: vehicle and districts, and where the account stands. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { CheckCircle2, Circle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ServedDistricts } from '@/components/ServedDistricts';
import { Alert, Button, Field, LinkButton, Loading, PageHeader, QueryState, Select } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useCourierDashboard } from '@/lib/dashboards';
import { toast } from '@/lib/toast';
import { useAreaName, useCourier, type CourierMe } from './common';

function ProfileForm({ me }: { me: CourierMe }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const area = useAreaName();
  const [vehicle, setVehicle] = useState(me.vehicle);
  const [areas, setAreas] = useState(me.service_area_ids);
  const save = useMutation({
    mutationFn: async () => api.patch('/delivery/profile', { vehicle, service_area_ids: [me.base_area_id, ...areas.filter((a) => a !== me.base_area_id)] }),
    onSuccess: () => { toast.success(t('courier.profile.saved')); void qc.invalidateQueries({ queryKey: ['courier-me'] }); void qc.invalidateQueries({ queryKey: ['d-requests'] }); },
  });
  return (
    <form className="card space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <p className="text-sm text-muted-fg">{t('courier.profile.base', { area: area(me.base_area_id) })}</p>
      <Field label={t('delivery.vehicle')}>
        <Select value={vehicle} onChange={(e) => setVehicle(e.target.value)}>{['walk', 'bicycle', 'motorbike', 'van'].map((k) => <option key={k} value={k}>{t(`delivery.vehicles.${k}`)}</option>)}</Select>
      </Field>
      <fieldset>
        <legend className="label">{t('delivery.serviceAreas')}</legend>
        <ServedDistricts value={areas} onChange={setAreas} base={me.base_area_id} />
      </fieldset>
      {save.isError && <Alert tone="danger">{errorMessage(save.error, t)}</Alert>}
      <Button size="lg" className="w-full" loading={save.isPending}>{t('courier.profile.save')}</Button>
    </form>
  );
}

export function DeliveryProfile() {
  const { t } = useTranslation();
  const me = useCourier();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('nav.areasVehicle')} />
      <QueryState query={me} loading={<Loading rows={2} className="h-32" />}>{(data) => <ProfileForm me={data} />}</QueryState>
    </div>
  );
}

/** Registered → verified → NID sent → NID approved → account approved → rules accepted, and the one thing to do next. */
export function DeliveryStatus() {
  const { t } = useTranslation();
  const dash = useCourierDashboard();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('nav.nidStatus')} />
      <QueryState query={dash} loading={<Loading rows={6} className="h-12" />}>
        {(d) => {
          const nid = d.steps.identity === 'approved';
          const steps = [
            ['registered', true], ['verified', true], ['nidSent', d.steps.identity !== 'none'], ['nidOk', nid],
            ['approved', d.steps.approval === 'approved'], ['rules', d.rules_acknowledged],
          ] as const;
          const next = steps.findIndex(([, done]) => !done);
          return (
            <>
              <ol className="card divide-y divide-border px-4">
                {steps.map(([k, done], i) => (
                  <li key={k} className="flex min-h-14 items-center gap-3 py-2" aria-current={i === next ? 'step' : undefined}>
                    {done ? <CheckCircle2 className="h-6 w-6 shrink-0 text-success" aria-hidden /> : <Circle className={clsx('h-6 w-6 shrink-0', i === next ? 'text-warn' : 'text-muted-fg')} aria-hidden />}
                    <span className={clsx('min-w-0 flex-1', i === next && 'font-semibold')}>{t(`courier.status.${k}`)}<span className="sr-only"> ({t(`onboarding.state.${done ? 'done' : i === next ? 'now' : 'later'}`)})</span></span>
                  </li>
                ))}
              </ol>
              {next < 0 ? <Alert tone="success">{t('courier.status.allDone')}</Alert>
                : steps[next][0] === 'rules' ? <LinkButton to="/delivery/rules" size="lg" className="w-full">{t('delivery.readRules')}</LinkButton>
                  : <Alert tone="warn">{t('courier.status.waiting')}</Alert>}
            </>
          );
        }}
      </QueryState>
    </div>
  );
}
