import '@/i18n/later';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Loading, PageHeader, QueryState, Select, Skeleton } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { disablePush, enablePush, pushIsOn, pushSupported, type PushConfig } from '@/lib/push';
import { loadMe } from '@/lib/session';
import { useAuth } from '@/store/auth';

export const NOTIFY_EVENTS = ['offer_new', 'offer_selected', 'fee_verified', 'delivered', 'message', 'kyc', 'invite', 'new_request'] as const;
const CHANNELS = ['email', 'push'] as const;
type Prefs = Record<(typeof NOTIFY_EVENTS)[number], Record<(typeof CHANNELS)[number], boolean>>;

function PushDevice() {
  const { t } = useTranslation();
  const userId = useAuth((s) => s.me!.id);
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ['push-config'], queryFn: async () => (await api.get<PushConfig>('/notifications/push/config')).data });
  const state = useQuery({ queryKey: ['push-state', userId], queryFn: () => pushIsOn(userId) });
  const toggle = useMutation({
    mutationFn: async (on: boolean) => {
      if (!on) return disablePush().then(() => true);
      return enablePush(userId, config.data!.public_key!);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['push-state', userId] }),
  });
  if (config.isLoading || state.isLoading) return <Skeleton className="h-24" />;
  const on = !!state.data;
  const unavailable = !pushSupported() ? 'unsupported' : !config.data?.enabled ? 'serverOff' : Notification.permission === 'denied' ? 'denied' : null;
  return (
    <section className="card space-y-3 p-5">
      <div><h2 className="flex items-center gap-2 text-lg font-semibold"><BellRing className="h-5 w-5" aria-hidden />{t('notify.deviceTitle')}</h2><p className="text-sm text-muted-fg">{t('notify.deviceSub')}</p></div>
      {toggle.isError && <Alert tone="danger">{errorMessage(toggle.error, t)}</Alert>}
      {toggle.data === false && <Alert>{t('notify.denied')}</Alert>}
      {unavailable ? <Alert>{t(`notify.${unavailable}`)}</Alert> : (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant={on ? 'secondary' : 'primary'} loading={toggle.isPending} onClick={() => toggle.mutate(!on)}>{t(on ? 'notify.turnOff' : 'notify.turnOn')}</Button>
          {on && <span className="text-sm text-success">{t('notify.isOn')}</span>}
        </div>
      )}
    </section>
  );
}

/** Emails and pushes are written by the server in the language stored on the profile. */
function MessageLanguage() {
  const { t } = useTranslation();
  const profile = useAuth((s) => s.me?.profile);
  const save = useMutation({ mutationFn: async (language: string) => { await api.patch('/me', { language }); await loadMe(); } });
  if (!profile) return null;
  return (
    <section className="card space-y-3 p-5">
      {save.isError && <Alert tone="danger">{errorMessage(save.error, t)}</Alert>}
      <Field label={t('notify.language')}>
        <Select value={save.isPending ? save.variables : profile.language} disabled={save.isPending} onChange={(e) => save.mutate(e.target.value)} aria-label={t('notify.language')}>
          <option value="bn">বাংলা</option>
          <option value="en">English</option>
        </Select>
      </Field>
    </section>
  );
}

export function NotificationSettingsPage() {
  const { t } = useTranslation();
  const courier = useAuth((s) => s.me?.account_type === 'delivery');
  const events = NOTIFY_EVENTS.filter((e) => courier || e !== 'new_request');
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ['notify-prefs'], queryFn: async () => (await api.get<{ preferences: Prefs }>('/notifications/preferences')).data.preferences });
  const save = useMutation({
    mutationFn: async (v: { event: string; channel: string; on: boolean }) => (await api.patch<{ preferences: Prefs }>('/notifications/preferences', { preferences: { [v.event]: { [v.channel]: v.on } } })).data.preferences,
    onSuccess: (p) => qc.setQueryData(['notify-prefs'], p),
  });
  const pending = (event: string, channel: string) => save.isPending && save.variables?.event === event && save.variables.channel === channel;
  return (
    <div>
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader title={t('notify.title')} sub={t('notify.sub')} />
        <PushDevice />
        <MessageLanguage />
        <section className="card p-5">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold"><Mail className="h-5 w-5" aria-hidden />{t('notify.what')}</h2>
          <p className="mb-4 text-sm text-muted-fg">{t('notify.digestHelp')}</p>
          {save.isError && <Alert tone="danger">{errorMessage(save.error, t)}</Alert>}
          <QueryState query={prefs} loading={<Loading rows={5} className="h-12" />}>
          {(data) => (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-fg">
                  <th scope="col" className="py-2 pr-2 font-medium">{t('notify.event')}</th>
                  {CHANNELS.map((c) => <th key={c} scope="col" className="w-20 py-2 text-center font-medium">{t(`notify.${c}`)}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {events.map((e) => (
                  <tr key={e}>
                    <th scope="row" className="py-3 pr-2 text-left font-normal"><span className="block font-medium">{t(`notify.events.${e}.title`)}</span><span className="text-xs text-muted-fg">{t(`notify.events.${e}.hint`)}</span></th>
                    {CHANNELS.map((c) => (e === 'new_request' && c === 'email' ? <td key={c} className="text-center text-muted-fg" aria-hidden>—</td> : (
                      <td key={c} className="text-center">
                        <label className="inline-grid h-11 w-11 cursor-pointer place-items-center rounded-lg hover:bg-muted">
                          <span className="sr-only">{`${t(`notify.events.${e}.title`)}: ${t(`notify.${c}`)}`}</span>
                          <input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={data[e][c]} disabled={pending(e, c)} onChange={(x) => save.mutate({ event: e, channel: c, on: x.target.checked })} />
                        </label>
                      </td>
                    )))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          </QueryState>
          <p className="mt-4 text-xs text-muted-fg">{t('notify.always')}</p>
        </section>
      </div>
    </div>
  );
}
