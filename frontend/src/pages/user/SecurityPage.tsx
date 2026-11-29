import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, MonitorSmartphone, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Alert, Badge, Button, Field, Input, Loading, PageHeader, QueryState } from '@/components/ui';
import { dateFmt } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { completeLogin } from '@/lib/session';
import { BackupCodes, TotpSetup, type SetupInfo } from '@/pages/auth/AuthPages';
import { useAuth } from '@/store/auth';

interface SessionRow { id: string; device: string; ip: string | null; created_at: string; last_seen_at: string; current: boolean }

function Sessions() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const q = useQuery({ queryKey: ['me', 'sessions'], queryFn: async () => (await api.get<SessionRow[]>('/me/sessions')).data });
  const onError = (e: unknown) => setErr(errorMessage(e, t));
  const revoke = useMutation({ mutationFn: (id: string) => api.delete(`/me/sessions/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'sessions'] }), onError });
  const revokeAll = useMutation({
    mutationFn: (keep_current: boolean) => api.post('/me/sessions/revoke-all', { keep_current }),
    onSuccess: (_d, keep) => { if (keep) qc.invalidateQueries({ queryKey: ['me', 'sessions'] }); else { useAuth.getState().clear(); nav('/login'); } },
    onError,
  });
  return (
    <section className="card space-y-4 p-5">
      <div><h2 className="flex items-center gap-2 text-lg font-semibold"><MonitorSmartphone className="h-5 w-5" aria-hidden />{t('security.sessions')}</h2><p className="text-sm text-muted-fg">{t('security.sessionsSub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <QueryState query={q} loading={<Loading rows={2} />}>
        {(rows) => (
        <ul className="divide-y divide-border">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-medium">{s.device}{s.current && <Badge tone="primary">{t('security.thisDevice')}</Badge>}</p>
                <p className="text-xs text-muted-fg">{t('security.lastSeen', { date: dateFmt(s.last_seen_at) })} · {t('security.since', { date: dateFmt(s.created_at) })}{s.ip ? ` · ${t('security.ip')} ${s.ip}` : ''}</p>
              </div>
              {!s.current && <Button size="sm" variant="secondary" loading={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)}><LogOut className="h-4 w-4" />{t('security.revoke')}</Button>}
            </li>
          ))}
        </ul>
        )}
      </QueryState>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" loading={revokeAll.isPending && revokeAll.variables} onClick={() => revokeAll.mutate(true)}>{t('security.revokeOthers')}</Button>
        <Button size="sm" variant="danger" loading={revokeAll.isPending && !revokeAll.variables} onClick={() => revokeAll.mutate(false)}>{t('security.revokeAll')}</Button>
      </div>
    </section>
  );
}

function ReplaceAuthenticator() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const { register, handleSubmit, reset, formState: { isSubmitting } } = useForm<{ password: string; code: string }>();
  const submit = async (v: { password: string; code: string }) => {
    setErr('');
    try { setInfo((await api.post<SetupInfo>('/me/totp/reenrol', v)).data); reset(); } catch (x) { setErr(errorMessage(x, t)); }
  };
  return (
    <section className="card space-y-4 p-5">
      <div><h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck className="h-5 w-5" aria-hidden />{t('security.reenrolTitle')}</h2><p className="text-sm text-muted-fg">{t('security.reenrolSub')}</p></div>
      {codes ? <><Alert tone="success">{t('security.reenrolDone')}</Alert><BackupCodes codes={codes} onDone={() => { setCodes(null); setInfo(null); }} /></>
        : info ? <TotpSetup info={info} confirmPath="/auth/totp/reenrol/confirm" onDone={async (tok, backup) => { await completeLogin(tok); setCodes(backup ?? []); }} />
        : (
          <form onSubmit={handleSubmit(submit)} className="grid gap-3 sm:grid-cols-2">
            {err && <div className="sm:col-span-2"><Alert tone="danger">{err}</Alert></div>}
            <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" {...register('password', { required: true })} /></Field>
            <Field label={t('auth.totpEnter')} hint={t('auth.totpLoginHint')}><Input autoComplete="one-time-code" {...register('code', { required: true, minLength: 6 })} /></Field>
            <div className="sm:col-span-2"><Button loading={isSubmitting}>{t('auth.continue')}</Button></div>
          </form>
        )}
    </section>
  );
}

export function SecurityPage() {
  const { t } = useTranslation();
  return (
    <div className="space-y-6">
      <PageHeader title={t('security.title')} />
      <Sessions />
      <ReplaceAuthenticator />
    </div>
  );
}
