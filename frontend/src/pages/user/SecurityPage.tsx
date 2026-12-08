import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut, Mail, MonitorSmartphone, ShieldCheck, Smartphone, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Field, Input, Loading, PageHeader, QueryState } from '@/components/ui';
import { EmailCodeStep, StepUpProof, useMyVerification, usableMethods, type MyMethod, type VerificationOverview } from '@/components/verification';
import { dateFmt, num } from '@/i18n';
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

// ------------------------------------------------------------ ways of verifying
const ICON: Record<string, LucideIcon> = { totp: Smartphone, email_otp: Mail };
type Panel = { kind: 'add' | 'remove'; key: string } | null;

/** A labelled box under a method's row, for one multi-step action (add, remove, new backup codes). */
function ActionPanel({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section role="region" aria-labelledby={id} className="mt-3 space-y-3 rounded-xl border border-border bg-muted/40 p-4">
      <div className="flex items-start justify-between gap-2">
        <h4 id={id} className="font-semibold">{title}</h4>
        <Button size="sm" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
      </div>
      {children}
    </section>
  );
}

/** A code from another method the person has, then the explicit "remove" click. */
function RemoveMethod({ m, choices, onDone, onClose }: { m: MyMethod; choices: string[]; onDone: (o: VerificationOverview) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [method, setMethod] = useState(choices[0] ?? '');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const go = useMutation({
    mutationFn: async () => (await api.post<VerificationOverview>(`/me/verification/${m.key}/remove`, { proof_method: method, code })).data,
    onSuccess: onDone,
    onError: (x) => setErr(errorMessage(x, t)),
  });
  const name = t(`verify.methods.${m.key}.title`);
  return (
    <ActionPanel title={t('security.removeTitle', { method: name })} onClose={onClose}>
      <Alert tone="warn">{t(m.key === 'totp' ? 'security.removeWarnTotp' : 'security.removeWarn')}</Alert>
      <StepUpProof choices={choices} method={method} onMethod={(k) => { setMethod(k); setCode(''); setErr(''); }} code={code} onCode={(c) => { setCode(c); setErr(''); }} error={err} disabled={go.isPending} />
      <Button variant="danger" loading={go.isPending} disabled={code.length !== 6} onClick={() => go.mutate()}>{t('security.removeConfirm')}</Button>
    </ActionPanel>
  );
}

/** Step-up with a method the person has, then the QR code, then backup codes when the server made new ones. */
function AddTotp({ choices, onDone, onClose }: { choices: string[]; onDone: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [method, setMethod] = useState(choices[0] ?? '');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const start = useMutation({
    mutationFn: async () => (await api.post<SetupInfo>('/me/verification/totp/start', { proof_method: method, code })).data,
    onSuccess: setInfo,
    onError: (x) => setErr(errorMessage(x, t)),
    gcTime: 0, // the setup secret must not outlive its screen in the mutation cache
  });
  const { reset: forgetSetup } = start;
  useEffect(() => forgetSetup, [forgetSetup]);
  return (
    <ActionPanel title={t('security.addTotpTitle')} onClose={onClose}>
      {codes ? <BackupCodes codes={codes} onDone={onDone} />
        : info ? <TotpSetup info={info} confirmPath="/me/verification/totp/confirm" body={{ setup_token: info.setup_token }} onDone={(_tok, backup) => { forgetSetup(); setInfo(null); if (backup?.length) setCodes(backup); else onDone(); }} />
        : (
          <>
            <p className="text-sm text-muted-fg">{t('security.addTotpSub')}</p>
            <StepUpProof choices={choices} method={method} onMethod={(k) => { setMethod(k); setCode(''); setErr(''); }} code={code} onCode={(c) => { setCode(c); setErr(''); }} error={err} disabled={start.isPending} />
            <Button loading={start.isPending} disabled={code.length !== 6} onClick={() => start.mutate()}>{t('auth.continue')}</Button>
          </>
        )}
    </ActionPanel>
  );
}

/** A code sent to the account's Gmail address (purpose enrol), checked at six digits. Proves the address too. */
function AddEmail({ onDone, onClose }: { onDone: (o: VerificationOverview) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [err, setErr] = useState('');
  const enrol = useMutation({
    mutationFn: async (code: string) => (await api.post<VerificationOverview>('/me/verification/email-otp/enrol', { code })).data,
    onSuccess: (o) => {
      const me = useAuth.getState().me;
      if (me) useAuth.getState().setMe({ ...me, email_verified: true });
      onDone(o);
    },
    onError: (x) => setErr(errorMessage(x, t)),
  });
  return (
    <ActionPanel title={t('security.addEmailTitle')} onClose={onClose}>
      <EmailCodeStep sendPath="/me/verification/email-otp/send" sendBody={{ purpose: 'enrol' }} error={err} disabled={enrol.isPending}
        onCode={(c) => { setErr(''); if (c.length === 6 && !enrol.isPending) enrol.mutate(c); }} />
    </ActionPanel>
  );
}

function Methods({ o, initialAdd }: { o: VerificationOverview; initialAdd: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isAdmin = useAuth((s) => s.me?.account_type === 'admin');
  const usable = usableMethods(o);
  const shown = o.methods.filter((m) => ICON[m.key] && (m.enrolled || m.enabled));
  const canAdd = (key: string) => shown.some((m) => m.key === key && m.enabled && !m.enrolled);
  const [panel, setPanel] = useState<Panel>(initialAdd && canAdd(initialAdd) ? { kind: 'add', key: initialAdd } : null);
  const [done, setDone] = useState('');
  const baseId = useId();
  const finish = (text: string, o2?: VerificationOverview) => {
    setPanel(null);
    setDone(text);
    if (o2) qc.setQueryData(['me', 'verification'], o2);
    void qc.invalidateQueries({ queryKey: ['me', 'verification'] });
  };
  /** Why this method cannot be removed, or '' when it can. */
  const blocked = (m: MyMethod) => (isAdmin && m.key === 'totp' ? t('errors.admin_requires_totp') : !usable.some((k) => k !== m.key) ? t('errors.last_method') : '');
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck className="h-5 w-5" aria-hidden />{t('security.methodsTitle')}</h2>
        <p className="text-sm text-muted-fg">{t('security.methodsSub')}</p>
      </div>
      {done && <Alert tone="success">{done}</Alert>}
      <ul className="divide-y divide-border">
        {shown.map((m) => {
          const Icon = ICON[m.key];
          const name = t(`verify.methods.${m.key}.title`);
          const why = m.enrolled ? blocked(m) : '';
          const whyId = `${baseId}-${m.key}-why`;
          const open = panel?.key === m.key ? panel : null;
          return (
            <li key={m.key} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden /></span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{name}</h3><Badge tone={m.enrolled ? 'success' : 'muted'}>{t(m.enrolled ? 'security.enrolled' : 'security.notEnrolled')}</Badge></div>
                    {m.enrolled && (
                      <p className="text-xs text-muted-fg">
                        {m.enrolled_at && t('security.addedOn', { date: dateFmt(m.enrolled_at) })}
                        {' · '}{m.last_used_at ? t('security.lastUsed', { date: dateFmt(m.last_used_at) }) : t('security.neverUsed')}
                      </p>
                    )}
                    {!m.enabled && m.enrolled && <p className="text-xs text-muted-fg">{t('security.switchedOff')}</p>}
                    {why && <p id={whyId} className="mt-1 text-xs text-muted-fg">{why}</p>}
                  </div>
                </div>
                {!open && (m.enrolled
                  ? <Button size="sm" variant="secondary" disabled={!!why} title={why || undefined} aria-describedby={why ? whyId : undefined} onClick={() => { setDone(''); setPanel({ kind: 'remove', key: m.key }); }}>{t('common.remove')}</Button>
                  : <Button size="sm" onClick={() => { setDone(''); setPanel({ kind: 'add', key: m.key }); }}>{t('security.add')}</Button>)}
              </div>
              {open?.kind === 'remove' && <RemoveMethod m={m} choices={usable.filter((k) => k !== m.key)} onClose={() => setPanel(null)} onDone={(o2) => finish(t('security.removed', { method: name }), o2)} />}
              {open?.kind === 'add' && m.key === 'totp' && <AddTotp choices={usable} onClose={() => setPanel(null)} onDone={() => finish(t('security.added', { method: name }))} />}
              {open?.kind === 'add' && m.key === 'email_otp' && <AddEmail onClose={() => setPanel(null)} onDone={(o2) => finish(t('security.added', { method: name }), o2)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** New backup codes replace the old ones: asked once, then confirmed with a code (never a backup code). */
function BackupCodesCard({ o }: { o: VerificationOverview }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const choices = usableMethods(o);
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState(choices[0] ?? '');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const close = () => { setOpen(false); setCode(''); setErr(''); };
  const go = useMutation({
    mutationFn: async () => (await api.post<{ backup_codes: string[] }>('/me/backup-codes/regenerate', { proof_method: method, code })).data,
    onSuccess: (d) => { setCodes(d.backup_codes); close(); void qc.invalidateQueries({ queryKey: ['me', 'verification'] }); },
    onError: (x) => setErr(errorMessage(x, t)),
    gcTime: 0, // the new codes must not outlive their screen in the mutation cache
  });
  const { reset: forgetCodes } = go;
  useEffect(() => forgetCodes, [forgetCodes]);
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><KeyRound className="h-5 w-5" aria-hidden />{t('security.backupTitle')}</h2>
        <p className="text-sm text-muted-fg">{t('security.backupLeft', { n: num(o.backup_codes_left) })}</p>
      </div>
      {codes ? <BackupCodes codes={codes} onDone={() => { setCodes(null); forgetCodes(); }} />
        : open ? (
          <ActionPanel title={t('security.backupNew')} onClose={close}>
            <Alert tone="warn">{t('security.backupNewWarn')}</Alert>
            <StepUpProof choices={choices} method={method} onMethod={(k) => { setMethod(k); setCode(''); setErr(''); }} code={code} onCode={(c) => { setCode(c); setErr(''); }} error={err} disabled={go.isPending} />
            <Button variant="danger" loading={go.isPending} disabled={code.length !== 6} onClick={() => go.mutate()}>{t('security.backupNewConfirm')}</Button>
          </ActionPanel>
        ) : <Button variant="secondary" onClick={() => setOpen(true)}>{t('security.backupNew')}</Button>}
    </section>
  );
}

/** Settings → Sessions: where I am signed in. An old "add a method" link (?add=) belongs to Security. */
export function SessionsPage() {
  const [params] = useSearchParams();
  if (params.get('add')) return <Navigate to={`/app/settings/security?${params.toString()}`} replace />;
  return <Sessions />;
}

export function SecurityPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const q = useMyVerification();
  const add = params.get('add');
  useEffect(() => { // from the "verify your Gmail" banner: bring the opened panel into view
    if (add && q.data) document.getElementById('methods')?.scrollIntoView({ block: 'start' });
  }, [add, q.data]);
  const totp = q.data?.methods.find((m) => m.key === 'totp');
  return (
    <div className="space-y-6">
      <PageHeader title={t('security.title')} sub={t('security.sub')} />
      <div id="methods">
        <QueryState query={q} loading={<Loading rows={2} />}>
          {(o) => <Methods o={o} initialAdd={add} />}
        </QueryState>
      </div>
      {q.data && totp?.enrolled && <BackupCodesCard o={q.data} />}
      {totp?.enrolled && <ReplaceAuthenticator />}
    </div>
  );
}
