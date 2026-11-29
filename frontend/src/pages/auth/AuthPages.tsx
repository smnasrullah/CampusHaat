import { useQuery } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { BadgeCheck, Download, Mail, ShieldCheck, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Captcha, captchaHeaders, useAuthConfig } from '@/components/Captcha';
import { CopyButton, InstitutionPicker } from '@/components/shared';
import { Alert, Button, Field, Input, Select } from '@/components/ui';
import { num } from '@/i18n';
import { api, errorCode, errorMessage } from '@/lib/api';
import { safeNext } from '@/lib/safeNext';
import { completeLogin } from '@/lib/session';
import { toast } from '@/lib/toast';
import { WORKSPACE_HOME, useAuth } from '@/store/auth';

export interface SetupInfo { setup_token: string; totp_uri: string; totp_secret: string }

/** Shared by register, first login and authenticator re-enrolment: scan QR, type the 6-digit code. */
export function TotpSetup({ info, onDone, confirmPath = '/auth/totp/confirm' }: { info: SetupInfo; onDone: (token: string, backup: string[] | null, mustChange: boolean) => void; confirmPath?: string }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const { data } = await api.post(confirmPath, { setup_token: info.setup_token, code });
      onDone(data.access_token, data.backup_codes, data.must_change_password);
    } catch (x) {
      setErr(errorMessage(x, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="text-center">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><ShieldCheck className="h-6 w-6" /></div>
        <h1 className="text-2xl font-bold">{t('auth.totpTitle')}</h1>
        <p className="mt-2 text-sm text-muted-fg">{t('auth.totpScan')}</p>
      </div>
      <div className="mx-auto w-fit rounded-2xl bg-white p-4 shadow-soft"><QRCodeSVG value={info.totp_uri} size={176} title={t('auth.qrAlt')} /></div>
      <details className="rounded-lg border border-border p-3 text-sm">
        <summary className="cursor-pointer text-muted-fg">{t('auth.totpManual')}</summary>
        <div className="mt-2 flex items-center justify-between gap-2"><code className="break-all text-xs">{info.totp_secret}</code><CopyButton text={info.totp_secret} /></div>
      </details>
      <Field label={t('auth.totpEnter')} error={err}>
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="text-center text-2xl tracking-[.5em]" autoFocus />
      </Field>
      <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.length !== 6}>{t('auth.verify')}</Button>
    </form>
  );
}

export function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useTranslation();
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([codes.join('\n')], { type: 'text/plain' }));
    a.download = 'campushaat-backup-codes.txt';
    a.click();
  };
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">{t('auth.backupTitle')}</h1>
      <Alert tone="warn">{t('auth.backupWarn')}</Alert>
      <ul className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/50 p-4 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={download}><Download className="h-4 w-4" />.txt</Button>
        <Button className="flex-1" onClick={onDone}>{t('auth.backupDone')}</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Register
interface RegForm { email: string; phone: string; password: string; full_name: string; profession: string; department: string; batch_year: string; accept_terms: boolean }
interface RegStatus { email_verified: boolean; phone_verified: boolean; sms_failed: boolean; resend_after: number; completed: boolean; setup: SetupInfo | null }

/** Counts down from `from` seconds; restart by changing `from` (or `stamp`). */
function useCountdown(from: number, stamp: number) {
  const [left, setLeft] = useState(from);
  useEffect(() => {
    setLeft(from);
    if (from <= 0) return;
    const id = window.setInterval(() => setLeft((n) => (n <= 1 ? (window.clearInterval(id), 0) : n - 1)), 1000);
    return () => window.clearInterval(id);
  }, [from, stamp]);
  return left;
}

/** Step 2: prove the email (link, any device) and the phone (SMS code). Polls until both are done. */
function VerifyContact({ regToken, email, phone, firstResend, onSetup }: { regToken: string; email: string; phone: string; firstResend: number; onSetup: (s: SetupInfo) => void }) {
  const { t } = useTranslation();
  const cfg = useAuthConfig();
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [resend, setResend] = useState({ after: firstResend, stamp: 0 });
  const left = useCountdown(resend.after, resend.stamp);
  const status = useQuery({
    queryKey: ['reg-status', regToken],
    queryFn: async () => (await api.post<RegStatus>('/auth/register/status', { registration_token: regToken })).data,
    refetchInterval: (q) => (q.state.data?.completed ? false : 4000),
  });
  const s = status.data;
  useEffect(() => { if (s?.setup) onSetup(s.setup); }, [s?.setup, onSetup]);

  const withCaptcha = async (fn: () => Promise<void>) => {
    setErr(''); setNote('');
    try { await fn(); } catch (x) { setErr(errorMessage(x, t)); } finally { setCaptcha(null); setCaptchaKey((k) => k + 1); }
  };
  const verifyPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<RegStatus>('/auth/register/phone/verify', { registration_token: regToken, code });
      status.refetch();
      if (data.setup) onSetup(data.setup);
    } catch (x) { setErr(errorMessage(x, t)); } finally { setBusy(false); }
  };
  const needCaptcha = cfg.data?.captcha === 'turnstile';
  const done = <BadgeCheck className="h-5 w-5 text-success" aria-hidden />;

  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">{t('auth.verifyTitle')}</h1><p className="mt-1 text-sm text-muted-fg">{t('auth.step', { n: 2, total: 3 })}</p><p className="mt-2 text-sm text-muted-fg">{t('auth.verifySub', { email, phone })}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      {note && <Alert tone="success">{note}</Alert>}
      <section className="card space-y-3 p-4" aria-live="polite">
        <h2 className="flex items-center gap-2 font-semibold"><Mail className="h-4 w-4" aria-hidden />{t('auth.emailStep')}{s?.email_verified && done}</h2>
        {s?.email_verified ? <p className="text-sm text-success">{t('auth.emailDone')}</p> : <>
          <p className="text-sm text-muted-fg">{t('auth.emailWaiting')}</p>
          <Button variant="secondary" size="sm" disabled={needCaptcha && !captcha} onClick={() => withCaptcha(async () => { await api.post('/auth/register/email/resend', { registration_token: regToken }, captchaHeaders(captcha)); setNote(t('auth.emailResent')); })}>{t('auth.resendEmail')}</Button>
        </>}
      </section>
      <section className="card space-y-3 p-4" aria-live="polite">
        <h2 className="flex items-center gap-2 font-semibold"><Smartphone className="h-4 w-4" aria-hidden />{t('auth.phoneStep')}{s?.phone_verified && done}</h2>
        {s?.phone_verified ? <p className="text-sm text-success">{t('auth.phoneDone')}</p> : <>
          {s?.sms_failed && <Alert tone="warn">{t('auth.smsFailed')}</Alert>}
          <form onSubmit={verifyPhone} className="space-y-3">
            <Field label={t('auth.smsCode')}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="text-center text-2xl tracking-[.5em]" /></Field>
            <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6}>{t('auth.verify')}</Button>
          </form>
          <Button variant="ghost" size="sm" disabled={left > 0 || (needCaptcha && !captcha)} onClick={() => withCaptcha(async () => { const { data } = await api.post('/auth/register/phone/resend', { registration_token: regToken }, captchaHeaders(captcha)); setCode(''); setResend({ after: data.resend_after, stamp: Date.now() }); })}>
            {left > 0 ? t('auth.resendIn', { n: num(left) }) : t('auth.resendSms')}
          </Button>
        </>}
      </section>
      {!(s?.email_verified && s?.phone_verified) && <Captcha key={captchaKey} onToken={setCaptcha} />}
      <p className="text-xs text-muted-fg">{t('auth.regExpires', { hours: num(cfg.data?.registration_hours ?? 48) })}</p>
    </div>
  );
}

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const [step, setStep] = useState<'form' | 'verify' | 'totp' | 'backup'>('form');
  const [reg, setReg] = useState<{ token: string; email: string; phone: string; resend: number } | null>(null);
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [institution, setInstitution] = useState<string | null>(null);
  const [noInstitution, setNoInstitution] = useState(false); // submitted without one
  const [err, setErr] = useState('');
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const cfg = useAuthConfig();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<RegForm>({ defaultValues: { profession: 'student' } });
  const onSetup = useCallback((s: SetupInfo) => { setInfo(s); setStep('totp'); }, []);

  const onSubmit = async (v: RegForm) => {
    setErr('');
    if (!institution) {
      setNoInstitution(true);
      document.getElementById('reg-institution')?.focus(); // opens the list right there
      return;
    }
    try {
      const { data } = await api.post<{ registration_token: string; resend_after: number }>(
        '/auth/register',
        { ...v, batch_year: v.batch_year ? Number(v.batch_year) : null, department: v.department || null, institution_id: institution, language: i18n.language === 'en' ? 'en' : 'bn' },
        captchaHeaders(captcha),
      );
      setReg({ token: data.registration_token, email: v.email, phone: v.phone, resend: data.resend_after });
      setStep('verify');
    } catch (x) {
      setErr(errorMessage(x, t));
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };

  if (step === 'verify' && reg) return <VerifyContact regToken={reg.token} email={reg.email} phone={reg.phone} firstResend={reg.resend} onSetup={onSetup} />;
  if (step === 'totp' && info)
    return <TotpSetup info={info} onDone={async (tok, backup) => { await completeLogin(tok); setCodes(backup ?? []); setStep('backup'); }} />;
  if (step === 'backup') return <BackupCodes codes={codes} onDone={() => nav('/app/kyc')} />;

  return (
    // noValidate: the messages are ours, in the chosen language; a missing university is flagged with the other fields
    <form noValidate onSubmit={handleSubmit(onSubmit, () => setNoInstitution(!institution))} className="space-y-4">
      <div><h1 className="text-3xl font-bold">{t('auth.registerTitle')}</h1><p className="mt-1 text-sm text-muted-fg">{t('auth.step', { n: 1, total: 3 })}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.fullName')} error={errors.full_name && t('common.required')}><Input {...register('full_name', { required: true, minLength: 2 })} autoComplete="name" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('auth.email')} error={errors.email && t('common.required')}><Input type="email" {...register('email', { required: true })} autoComplete="email" /></Field>
        <Field label={t('auth.phone')} error={errors.phone && t('common.required')}><Input type="tel" placeholder="01XXXXXXXXX" {...register('phone', { required: true })} autoComplete="tel" /></Field>
      </div>
      <Field label={t('auth.password')} hint={t('auth.passwordHint')} error={errors.password && t('auth.passwordHint')}>
        <Input type="password" {...register('password', { required: true, minLength: 10 })} autoComplete="new-password" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('auth.profession')}>
          <Select {...register('profession')}><option value="student">{t('auth.student')}</option><option value="teacher">{t('auth.teacher')}</option></Select>
        </Field>
        <Field label={t('auth.batch')}><Input type="number" {...register('batch_year')} placeholder="2022" /></Field>
      </div>
      <Field label={t('auth.university')} error={noInstitution && !institution ? t('auth.chooseUniversity') : undefined}><InstitutionPicker id="reg-institution" value={institution} onChange={setInstitution} /></Field>
      <Field label={t('auth.department')}><Input {...register('department')} /></Field>
      <div>
        <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" aria-invalid={errors.accept_terms ? true : undefined} {...register('accept_terms', { required: true })} />{t('auth.terms')}</label>
        <p className="flex gap-4 pl-7 text-sm"><Link className="link underline" to="/terms" target="_blank">{t('legal.terms')}</Link><Link className="link underline" to="/privacy" target="_blank">{t('legal.privacy')}</Link></p>
        {errors.accept_terms && <p className="text-xs text-danger" role="alert">{t('common.required')}</p>}
      </div>
      <Captcha key={captchaKey} onToken={setCaptcha} />
      <Button type="submit" size="lg" className="w-full" loading={isSubmitting} disabled={cfg.data?.captcha === 'turnstile' && !captcha}>{t('auth.createAccount')}</Button>
      <p className="text-center text-sm text-muted-fg">{t('auth.haveAccount')} <Link className="link underline" to="/login">{t('nav.login')}</Link></p>
    </form>
  );
}

// --------------------------------------------------------------------- Login
export function LoginPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [stage, setStage] = useState<'creds' | 'totp' | 'setup'>('creds');
  const [mfa, setMfa] = useState('');
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ identifier: string; password: string }>();
  const { workspace } = useAuth();

  const finish = async (token: string, mustChange: boolean) => {
    const me = await completeLogin(token);
    if (mustChange) return nav('/change-password');
    const ws = me?.roles.includes(workspace) ? workspace : 'user';
    nav(safeNext(sp.get('next')) ?? WORKSPACE_HOME[ws]);
  };

  const creds = async (v: { identifier: string; password: string }) => {
    setErr('');
    try {
      const { data } = await api.post('/auth/login', v, captchaHeaders(captcha));
      if (data.next === 'totp_setup') { setInfo(data); setStage('setup'); } else { setMfa(data.mfa_token); setStage('totp'); }
    } catch (x) {
      const c = errorCode(x);
      if (c === 'captcha_required' || c === 'captcha_failed' || needCaptcha) setNeedCaptcha(true);
      setErr(errorMessage(x, t));
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };
  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const { data } = await api.post('/auth/login/totp', { mfa_token: mfa, code });
      await finish(data.access_token, data.must_change_password);
    } catch (x) {
      setErr(errorMessage(x, t));
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'setup' && info) return <TotpSetup info={info} onDone={(tok, _b, must) => finish(tok, must)} />;
  if (stage === 'totp')
    return (
      <form onSubmit={submitCode} className="space-y-5">
        <div className="text-center"><div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><ShieldCheck className="h-6 w-6" /></div><h1 className="text-2xl font-bold">{t('auth.totpLogin')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.totpLoginHint')}</p></div>
        <Field label={t('auth.totpEnter')} error={err}><Input autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="text-center text-xl tracking-widest" /></Field>
        <Button className="w-full" size="lg" loading={busy} disabled={code.length < 6}>{t('auth.verify')}</Button>
      </form>
    );
  return (
    <form onSubmit={handleSubmit(creds)} className="space-y-4">
      <h1 className="text-3xl font-bold">{t('auth.loginTitle')}</h1>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.identifier')}><Input {...register('identifier', { required: true })} autoComplete="username" autoFocus /></Field>
      <Field label={t('auth.password')}><Input type="password" {...register('password', { required: true })} autoComplete="current-password" /></Field>
      <div className="text-right text-sm"><Link className="link inline-block py-1" to="/forgot">{t('auth.forgot')}</Link></div>
      {needCaptcha && <Captcha key={captchaKey} onToken={setCaptcha} />}
      <Button size="lg" className="w-full" loading={isSubmitting}>{t('nav.login')}</Button>
      <p className="text-center text-sm text-muted-fg">{t('auth.noAccount')} <Link className="link underline" to="/register">{t('nav.register')}</Link></p>
    </form>
  );
}

// ------------------------------------------------------------ Forgot password
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [err, setErr] = useState('');
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ identifier: string; code: string; new_password: string }>();
  const submit = async (v: { identifier: string; code: string; new_password: string }) => {
    setErr('');
    try {
      await api.post('/auth/password/reset', v, captchaHeaders(captcha));
      nav('/login', { state: { reset: true } });
    } catch (x) {
      if (['captcha_required', 'captcha_failed'].includes(errorCode(x))) setNeedCaptcha(true);
      setErr(errorMessage(x, t));
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div><h1 className="text-3xl font-bold">{t('auth.resetTitle')}</h1><p className="mt-1 text-sm text-muted-fg">{t('auth.resetSub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.identifier')}><Input {...register('identifier', { required: true })} /></Field>
      <Field label={t('auth.totpEnter')}><Input {...register('code', { required: true })} autoComplete="one-time-code" inputMode="numeric" /></Field>
      <Field label={t('auth.newPassword')} hint={t('auth.passwordHint')}><Input type="password" {...register('new_password', { required: true, minLength: 10 })} autoComplete="new-password" /></Field>
      {needCaptcha && <Captcha key={captchaKey} onToken={setCaptcha} />}
      <Button size="lg" className="w-full" loading={isSubmitting}>{t('common.submit')}</Button>
      <p className="text-center text-sm"><Link className="link inline-block py-1" to="/recover">{t('auth.lostAuthenticator')}</Link></p>
      <p className="text-center text-sm"><Link className="link inline-block py-1" to="/login">{t('common.back')}</Link></p>
    </form>
  );
}

// --------------------------------------------------- Forced password change
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ current_password: string; new_password: string }>();
  const submit = async (v: { current_password: string; new_password: string }) => {
    try {
      await api.post('/auth/password/change', v);
      toast.success(t('auth.resetOk'));
      // leave the guarded page first: clearing the session while still on it would redirect with ?next=/change-password
      nav('/login', { replace: true });
      useAuth.getState().clear();
    } catch (x) {
      setErr(errorMessage(x, t));
    }
  };
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <h1 className="text-2xl font-bold">{t('auth.mustChange')}</h1>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.currentPassword')}><Input type="password" autoComplete="current-password" {...register('current_password', { required: true })} /></Field>
      <Field label={t('auth.newPassword')} hint={t('auth.passwordHint')}><Input type="password" autoComplete="new-password" {...register('new_password', { required: true, minLength: 10 })} /></Field>
      <Button size="lg" className="w-full" loading={isSubmitting}>{t('common.save')}</Button>
    </form>
  );
}
