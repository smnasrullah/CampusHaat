import { KeyRound, MailCheck, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Captcha, captchaHeaders, useAuthConfig } from '@/components/Captcha';
import { Alert, Button, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { completeLogin } from '@/lib/session';
import { BackupCodes, TotpSetup, type SetupInfo } from '@/pages/auth/AuthPages';

const Icon = ({ children }: { children: React.ReactNode }) => <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">{children}</div>;
const BackToLogin = () => { const { t } = useTranslation(); return <p className="text-center text-sm"><Link className="link inline-block py-1" to="/login">{t('nav.login')}</Link></p>; };

/** Opened from the sign-up email. Confirms only on an explicit click (mail scanners prefetch links). */
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'both'>('idle');
  const [err, setErr] = useState('');
  const confirm = async () => {
    setState('busy'); setErr('');
    try {
      const { data } = await api.post<{ phone_verified: boolean }>('/auth/register/email/verify', { token: sp.get('t') ?? '' });
      setState(data.phone_verified ? 'both' : 'done');
    } catch (x) { setErr(errorMessage(x, t)); setState('idle'); }
  };
  return (
    <div className="space-y-5 text-center">
      <Icon><MailCheck className="h-6 w-6" /></Icon>
      <h1 className="text-2xl font-bold">{t('auth.verifyEmailTitle')}</h1>
      {state === 'done' || state === 'both' ? <Alert tone="success">{t(state === 'both' ? 'auth.verifyEmailPhoneToo' : 'auth.verifyEmailOk')}</Alert> : <>
        <p className="text-sm text-muted-fg">{t('auth.verifyEmailSub')}</p>
        {err && <Alert tone="danger">{err}</Alert>}
        <Button size="lg" className="w-full" loading={state === 'busy'} onClick={confirm} disabled={!sp.get('t')}>{t('auth.verifyEmailButton')}</Button>
      </>}
    </div>
  );
}

/** Lost authenticator AND no backup code left. */
export function RecoverStartPage() {
  const { t } = useTranslation();
  const cfg = useAuthConfig();
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ identifier: string }>();
  const submit = async (v: { identifier: string }) => {
    setErr('');
    try { await api.post('/auth/recovery/start', v, captchaHeaders(captcha)); setSent(true); } catch (x) { setErr(errorMessage(x, t)); setCaptcha(null); setCaptchaKey((k) => k + 1); }
  };
  if (sent) return <div className="space-y-5"><Alert tone="success">{t('auth.recoverSent')}</Alert><BackToLogin /></div>;
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div className="text-center"><Icon><KeyRound className="h-6 w-6" /></Icon><h1 className="text-2xl font-bold">{t('auth.recoverTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.recoverSub')}</p></div>
      <Alert tone="primary">{t('auth.recoverBackupFirst')}</Alert>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.identifier')}><Input {...register('identifier', { required: true })} autoComplete="username" /></Field>
      <Captcha key={captchaKey} onToken={setCaptcha} />
      <Button size="lg" className="w-full" loading={isSubmitting} disabled={cfg.data?.captcha === 'turnstile' && !captcha}>{t('common.submit')}</Button>
      <BackToLogin />
    </form>
  );
}

interface VerifyForm { sms_code: string; nid_number: string; password: string }

export function RecoverVerifyPage() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<VerifyForm>();
  const submit = async (v: VerifyForm) => {
    setErr('');
    try { await api.post('/auth/recovery/verify', { ...v, token: sp.get('t') ?? '' }); setDone(true); } catch (x) { setErr(errorMessage(x, t)); }
  };
  if (done) return <div className="space-y-5"><Alert tone="success">{t('auth.recoverSubmitted')}</Alert><BackToLogin /></div>;
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div><h1 className="text-2xl font-bold">{t('auth.recoverVerifyTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.recoverVerifySub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.smsCode')}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...register('sms_code', { required: true, minLength: 6 })} /></Field>
      <Field label={t('auth.nidNumber')}><Input inputMode="numeric" autoComplete="off" {...register('nid_number', { required: true, minLength: 10 })} /></Field>
      <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" {...register('password', { required: true })} /></Field>
      <Button size="lg" className="w-full" loading={isSubmitting}>{t('common.submit')}</Button>
    </form>
  );
}

/** After admin approval and the cool-off: password -> new authenticator -> new backup codes. */
export function RecoverCompletePage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ password: string }>();
  const submit = async (v: { password: string }) => {
    setErr('');
    try { setInfo((await api.post<SetupInfo>('/auth/recovery/complete', { ...v, token: sp.get('t') ?? '' })).data); } catch (x) { setErr(errorMessage(x, t)); }
  };
  if (codes) return <BackupCodes codes={codes} onDone={() => nav('/app')} />;
  if (info) return <TotpSetup info={info} confirmPath="/auth/totp/reenrol/confirm" onDone={async (tok, backup) => { await completeLogin(tok); setCodes(backup ?? []); }} />;
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div><h1 className="text-2xl font-bold">{t('auth.recoverCompleteTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.recoverCompleteSub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" {...register('password', { required: true })} /></Field>
      <Button size="lg" className="w-full" loading={isSubmitting}>{t('auth.continue')}</Button>
    </form>
  );
}

export function RecoverCancelPage() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cancel = async () => {
    setBusy(true); setErr('');
    try { await api.post('/auth/recovery/cancel', { token: sp.get('t') ?? '' }); setDone(true); } catch (x) { setErr(errorMessage(x, t)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5 text-center">
      <Icon><ShieldAlert className="h-6 w-6" /></Icon>
      <h1 className="text-2xl font-bold">{t('auth.recoverCancelTitle')}</h1>
      {done ? <Alert tone="success">{t('auth.recoverCancelled')}</Alert> : <>
        <p className="text-sm text-muted-fg">{t('auth.recoverCancelSub')}</p>
        {err && <Alert tone="danger">{err}</Alert>}
        <Button variant="danger" size="lg" className="w-full" loading={busy} onClick={cancel}>{t('auth.recoverCancelButton')}</Button>
      </>}
      <BackToLogin />
    </div>
  );
}
