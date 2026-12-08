/** Taking jobs or not, the hours it counts in, and the outdoor colours. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Input, Loading, PageHeader, QueryState } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { setOutdoor, useOutdoor } from '@/lib/outdoor';
import { toast } from '@/lib/toast';
import { useAvailability, useCourier, type CourierMe } from './common';

/** On / off for new requests: the biggest control on the screen, reachable with a thumb. The dot pulses while on. */
export function AvailabilitySwitch({ me }: { me: CourierMe }) {
  const { t } = useTranslation();
  const toggle = useAvailability();
  const on = toggle.isPending ? toggle.variables : me.available;
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => toggle.mutate(!on)}
      className={clsx('flex min-h-20 w-full items-center justify-between gap-4 rounded-[var(--radius)] border-2 px-5 text-left', on ? 'border-success bg-success text-success-fg' : 'border-field-border bg-card')}>
      <span>
        <span className="flex items-center gap-2 text-xl font-bold">
          {on && <span className="relative flex h-3 w-3" aria-hidden><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success-fg opacity-75" /><span className="relative inline-flex h-3 w-3 rounded-full bg-success-fg" /></span>}
          {t(on ? 'delivery.available' : 'delivery.unavailable')}
        </span>
        <span className="text-sm">{t(on ? 'delivery.availableHint' : 'delivery.unavailableHint')}</span>
      </span>
      <span className={clsx('flex h-9 w-16 shrink-0 items-center rounded-full border-2 p-1', on ? 'justify-end border-success-fg' : 'justify-start border-field-border')} aria-hidden><span className={clsx('h-6 w-6 rounded-full', on ? 'bg-success-fg' : 'bg-field-border')} /></span>
    </button>
  );
}

const DAYS = [5, 6, 0, 1, 2, 3, 4]; // Saturday first, as the week runs here; 0 = Monday for the server

function Hours({ me }: { me: CourierMe }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [days, setDays] = useState(me.work_days);
  const [start, setStart] = useState(me.work_start ?? '');
  const [end, setEnd] = useState(me.work_end ?? '');
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: async (v: { work_days: number[]; work_start: string | null; work_end: string | null }) => api.patch('/delivery/profile', v),
    onSuccess: () => { toast.success(t('courier.hours.saved')); void qc.invalidateQueries({ queryKey: ['courier-me'] }); void qc.invalidateQueries({ queryKey: ['d-requests'] }); },
    onError: (e) => setProblem(errorMessage(e, t)),
  });
  const submit = () => {
    setProblem('');
    if (!start !== !end || (start && start === end)) return setProblem(t('courier.hours.bad'));
    save.mutate({ work_days: days, work_start: start || null, work_end: end || null });
  };
  return (
    <form className="card space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <div><h2 className="text-lg font-semibold">{t('courier.hours.title')}</h2><p className="text-sm text-muted-fg">{t('courier.hours.hint')}</p></div>
      <fieldset>
        <legend className="label">{t('courier.hours.days')}</legend>
        <div className="flex flex-wrap gap-2">
          {DAYS.map((d) => <button type="button" key={d} className="chip min-h-12" aria-pressed={days.includes(d)} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{t(`courier.hours.day.${d}`)}</button>)}
        </div>
        <p className="mt-1 text-xs text-muted-fg">{t('courier.hours.daysHint')}</p>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('courier.hours.from')}><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label={t('courier.hours.to')}><Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      {(start || end) && <Button type="button" variant="ghost" onClick={() => { setStart(''); setEnd(''); }}>{t('courier.hours.clear')}</Button>}
      {problem && <Alert tone="danger">{problem}</Alert>}
      <Button size="lg" className="w-full" loading={save.isPending}>{t('courier.hours.save')}</Button>
    </form>
  );
}

export function OutdoorSwitch() {
  const { t } = useTranslation();
  const on = useOutdoor();
  return (
    <label className="card flex min-h-16 cursor-pointer items-center justify-between gap-4 px-4 py-3">
      <span><span className="block font-semibold">{t('courier.outdoor.title')}</span><span className="block text-sm text-muted-fg">{t('courier.outdoor.hint')}</span></span>
      <input type="checkbox" role="switch" className="h-7 w-7 shrink-0 accent-[hsl(var(--primary))]" checked={on} onChange={(e) => setOutdoor(e.target.checked)} />
    </label>
  );
}

export function DeliveryAvailability() {
  const { t } = useTranslation();
  const me = useCourier();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('nav.availability')} />
      <QueryState query={me} loading={<Loading rows={2} className="h-24" />}>
        {(data) => (
          <>
            <AvailabilitySwitch me={data} />
            {data.available && !data.on_duty && <Alert tone="warn">{t('courier.off.hours')}</Alert>}
            <Hours me={data} />
          </>
        )}
      </QueryState>
      <OutdoorSwitch />
    </div>
  );
}
