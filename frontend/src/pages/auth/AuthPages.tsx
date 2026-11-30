import { QRCodeSVG } from 'qrcode.react';
import { Download, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Captcha, captchaHeaders, useAuthConfig } from '@/components/Captcha';
import { OtpInput } from '@/components/OtpInput';
import { CopyButton, InstitutionPicker } from '@/components/shared';
import { Alert, Button, Field, Input, Loading, Select } from '@/components/ui';
import { EmailCodeStep, MethodCards, useVerificationMethods } from '@/components/verification';
import { num } from '@/i18n';
import { api, errorCode, errorMessage } from '@/lib/api';
import { safeNext } from '@/lib/safeNext';
import { completeLogin } from '@/lib/session';
import { toast } from '@/lib/toast';
import { WORKSPACE_HOME, useAuth } from '@/store/auth';

export interface SetupInfo { setup_token: string; totp_uri: string; totp_secret: string }
interface TokenOut { access_token: string; must_change_password?: boolean; backup_codes?: string[] | null }

const HeaderIcon = ({ children }: { children: React.ReactNode }) => <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">{children}</div>;
const StepNote = ({ n }: { n: number }) => { const { t } = useTranslation(); return <p className="text-sm text-muted-fg">{t('auth.step', { n: num(n), total: num(3) })}</p>; };

/** Runs `fn` once at a time: a code that reaches six digits verifies itself, and a click on Verify cannot send it twice. */
function useOnce() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = async (fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try { await fn(); } finally { running.current = false; setBusy(false); }
  };
  return [busy, run] as const;
}

/**
 * Shared by register, first login, re-enrolment and recovery: scan the QR, type the 6-digit code (it verifies itself
 * at six digits). `body` replaces `{setup_token}` in the confirm request (sign-up sends its registration token).
 * `onError` may take over an error (return true); otherwise it is shown under the boxes.
 */
export function TotpSetup({ info, onDone, confirmPath = '/auth/totp/confirm', body, onError }: {
  info: { totp_uri: string; totp_secret: string; setup_token?: string };
  onDone: (token: string, backup: string[] | null, mustChange: boolean) => void;
  confirmPath?: string; body?: Record<string, string>; onError?: (err: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, once] = useOnce();
  const confirm = (c: string) => once(async () => {
    setErr('');
    try {
      const { data } = await api.post<TokenOut>(confirmPath, { ...(body ?? { setup_token: info.setup_token }), code: c });
      onDone(data.access_token, data.backup_codes ?? null, !!data.must_change_password);
    } catch (x) {
      if (!onError?.(x)) setErr(errorMessage(x, t));
    }
  });
  const change = (v: string) => { setCode(v); if (v.length === 6) void confirm(v); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void confirm(code); }} className="space-y-5">
      <div className="text-center">
        <HeaderIcon><ShieldCheck className="h-6 w-6" aria-hidden /></HeaderIcon>
        <h1 className="text-2xl font-bold">{t('auth.totpTitle')}</h1>
        <p className="mt-2 text-sm text-muted-fg">{t('auth.totpScan')}</p>
      </div>
      <div className="mx-auto w-fit rounded-2xl bg-white p-4 shadow-soft"><QRCodeSVG value={info.totp_uri} size={176} title={t('auth.qrAlt')} /></div>
      <details className="rounded-lg border border-border p-3 text-sm">
        <summary className="cursor-pointer text-muted-fg">{t('auth.totpManual')}</summary>
        <div className="mt-2 flex items-center justify-between gap-2"><code className="break-all text-xs">{info.totp_secret}</code><CopyButton text={info.totp_secret} /></div>
      </details>
      <OtpInput value={code} onChange={change} label={t('auth.totpEnter')} error={err} disabled={busy} />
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
        <Button variant="secondary" onClick={download}><Download className="h-4 w-4" aria-hidden />.txt</Button>
        <Button className="flex-1" onClick={onDone}>{t('auth.backupDone')}</Button>
      </div>
    </div>
  );
}

/** The /auth/methods list, or what to show while it loads or fails. */
function MethodsGate({ children }: { children: (methods: NonNullable<ReturnType<typeof useVerificationMethods>['data']>) => React.ReactNode }) {
  const { t } = useTranslation();
  const q = useVerificationMethods();
  if (q.isPending) return <Loading rows={2} className="h-20" />;
  if (q.isError) return <Alert tone="danger" action={<Button type="button" size="sm" variant="secondary" onClick={() => q.refetch()}>{t('common.retry')}</Button>}>{errorMessage(q.error, t)}</Alert>;
  return <>{children(q.data)}</>;
}

// ------------------------------------------------------------------ Register
interface RegForm { email: string; phone: string; password: string; full_name: string; profession: string; department: string; batch_year: string; accept_terms: boolean }
interface Reg { token: string; methods: string[] }
type TotpInfo = { totp_uri: string; totp_secret: string };

/** Step 3 by email: a code is mailed only when the person asks; it verifies itself at six digits. */
function RegisterEmailProof({ reg, onDone, onExpired }: { reg: Reg; onDone: () => void; onExpired: (msg: string) => void }) {
  const { t } = useTranslation();
  const [err, setErr] = useState('');
  const [busy, once] = useOnce();
  const verify = (code: string) => once(async () => {
    setErr('');
    try {
      const { data } = await api.post<TokenOut>('/auth/register/email-otp/verify', { registration_token: reg.token, code });
      await completeLogin(data.access_token);
      onDone();
    } catch (x) {
      if (errorCode(x) === 'registration_expired') onExpired(errorMessage(x, t));
      else setErr(errorMessage(x, t));
    }
  });
  return (
    <div className="space-y-4">
      <div className="text-center"><HeaderIcon><Mail className="h-6 w-6" aria-hidden /></HeaderIcon><h1 className="text-2xl font-bold">{t('auth.emailCodeTitle')}</h1></div>
      <EmailCodeStep sendPath="/auth/email-otp/send" sendBody={{ purpose: 'signup', registration_token: reg.token }} onCode={(c) => { if (c.length === 6) void verify(c); }} error={err} disabled={busy} />
    </div>
  );
}

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const [step, setStep] = useState<'form' | 'choose' | 'proof' | 'backup'>('form');
  const [reg, setReg] = useState<Reg | null>(null);
  const [method, setMethod] = useState('');
  const [totp, setTotp] = useState<TotpInfo | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [institution, setInstitution] = useState<string | null>(null);
  const [noInstitution, setNoInstitution] = useState(false); // submitted without one
  const [err, setErr] = useState('');
  const [chooseErr, setChooseErr] = useState('');
  const [choosing, onceChoose] = useOnce();
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const cfg = useAuthConfig();
  const methodsQ = useVerificationMethods();
  const emailOn = !!methodsQ.data?.some((m) => m.key === 'email_otp' && m.enabled);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<RegForm>({ defaultValues: { profession: 'student' } });

  const restart = (msg: string) => { setErr(msg); setReg(null); setTotp(null); setMethod(''); setStep('form'); };
  /** A reclaimed Gmail address may only sign up by an emailed code: say so and switch to it. */
  const needsEmail = (x: unknown) => {
    if (errorCode(x) !== 'email_verification_required' || !reg?.methods.includes('email_otp')) return false;
    setChooseErr(errorMessage(x, t));
    setMethod('email_otp');
    setStep('choose');
    return true;
  };

  const onSubmit = async (v: RegForm) => {
    setErr('');
    if (!institution) {
      setNoInstitution(true);
      document.getElementById('reg-institution')?.focus(); // opens the list right there
      return;
    }
    try {
      const { data } = await api.post<{ registration_token: string; methods: string[] }>(
        '/auth/register',
        { ...v, batch_year: v.batch_year ? Number(v.batch_year) : null, department: v.department || null, institution_id: institution, language: i18n.language === 'en' ? 'en' : 'bn' },
        captchaHeaders(captcha),
      );
      setReg({ token: data.registration_token, methods: data.methods });
      setMethod(data.methods.length === 1 ? data.methods[0] : ''); // one way only: chosen for them, but still shown
      setChooseErr('');
      setStep('choose');
    } catch (x) {
      setErr(errorMessage(x, t));
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };

  const choose = () => onceChoose(async () => {
    if (!reg) return;
    setChooseErr('');
    if (method === 'email_otp') { setStep('proof'); return; } // the code is mailed from the next step, on request
    try {
      const { data } = await api.post<TotpInfo>('/auth/register/method', { registration_token: reg.token, method });
      setTotp(data);
      setStep('proof');
    } catch (x) {
      if (errorCode(x) === 'registration_expired') restart(errorMessage(x, t));
      else if (!needsEmail(x)) setChooseErr(errorMessage(x, t));
    }
  });

  if (step === 'backup') return <BackupCodes codes={codes} onDone={() => nav('/app/kyc')} />;

  if (step === 'proof' && reg) {
    return (
      <div className="space-y-4">
        <StepNote n={3} />
        {method === 'totp' && totp
          ? <TotpSetup info={totp} confirmPath="/auth/register/totp/confirm" body={{ registration_token: reg.token }} onError={(x) => {
            if (errorCode(x) === 'registration_expired') { restart(errorMessage(x, t)); return true; }
            return needsEmail(x);
          }} onDone={async (tok, backup) => {
            await completeLogin(tok);
            if (backup?.length) { setCodes(backup); setStep('backup'); } else nav('/app/kyc');
          }} />
          : <RegisterEmailProof reg={reg} onDone={() => nav('/app/kyc')} onExpired={restart} />}
        <Button type="button" variant="ghost" className="w-full" onClick={() => setStep('choose')}>{t('common.back')}</Button>
      </div>
    );
  }

  if (step === 'choose' && reg) {
    return (
      <div className="space-y-5">
        <div><h1 className="text-2xl font-bold">{t('verify.chooseMethod')}</h1><StepNote n={2} /></div>
        {chooseErr && <Alert tone="danger">{chooseErr}</Alert>}
        <MethodsGate>{(list) => <MethodCards methods={list} available={reg.methods} value={method} onChange={(k) => { setMethod(k); setChooseErr(''); }} />}</MethodsGate>
        <Button type="button" size="lg" className="w-full" loading={choosing} disabled={!reg.methods.includes(method)} onClick={() => void choose()}>{t('auth.continue')}</Button>
        <p className="text-xs text-muted-fg">{t('auth.regExpires', { hours: num(cfg.data?.registration_hours ?? 48) })}</p>
      </div>
    );
  }

  return (
    // noValidate: the messages are ours, in the chosen language; a missing university is flagged with the other fields
    <form noValidate onSubmit={handleSubmit(onSubmit, () => setNoInstitution(!institution))} className="space-y-4">
      <div><h1 className="text-3xl font-bold">{t('auth.registerTitle')}</h1><StepNote n={1} /></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.fullName')} error={errors.full_name && t('common.required')}><Input {...register('full_name', { required: true, minLength: 2 })} autoComplete="name" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('auth.email')} error={errors.email && t('common.required')}><Input type="email" {...register('email', { required: true })} autoComplete="email" /></Field>
        <Field label={t('auth.phone')} hint={t('verify.phoneNote')} error={errors.phone && t('common.required')}><Input type="tel" placeholder="01XXXXXXXXX" {...register('phone', { required: true })} autoComplete="tel" /></Field>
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
      {emailOn && <p className="text-center text-sm"><Link className="link inline-block py-1" to="/claim-email">{t('auth.claimLink')}</Link></p>}
    </form>
  );
}

// --------------------------------------------------------------------- Login
/** One enrolled method's code, or a backup code. `submit` gets the method and the code; it verifies by itself at six digits. */
function CodeEntry({ methods, initial, sendBody, onSubmit, busy, error, onClear }: {
  methods: string[]; initial: string; sendBody: (method: string) => unknown;
  onSubmit: (method: string, code: string) => void; busy: boolean; error: string; onClear: () => void;
}) {
  const { t } = useTranslation();
  const [method, setMethod] = useState(methods.includes(initial) ? initial : methods[0]);
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  const pick = (k: string) => { setMethod(k); setCode(''); onClear(); };
  return (
    <div className="space-y-4">
      {methods.length > 1 && !backup && <MethodCards methods={methods.map((key) => ({ key, enabled: true }))} available={methods} value={method} onChange={pick} phoneNote={false} />}
      {backup ? (
        <form onSubmit={(e) => { e.preventDefault(); onSubmit('backup_code', code.trim()); }} className="space-y-4">
          <Field label={t('auth.backupCodeLabel')} error={error}><Input autoFocus autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} className="font-mono" /></Field>
          <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.trim().length < 6}>{t('auth.verify')}</Button>
        </form>
      ) : method === 'email_otp' ? (
        <EmailCodeStep sendPath="/auth/email-otp/send" sendBody={sendBody('email_otp')} onCode={(c) => { if (c.length === 6) onSubmit('email_otp', c); }} error={error} disabled={busy} />
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); onSubmit(method, code); }} className="space-y-4">
          <OtpInput value={code} onChange={(v) => { setCode(v); if (v.length === 6) onSubmit(method, v); }} label={t('auth.totpEnter')} error={error} disabled={busy} autoFocus />
          <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.length !== 6}>{t('auth.verify')}</Button>
        </form>
      )}
      {methods.includes('totp') && (
        <Button type="button" variant="ghost" className="w-full" onClick={() => { setBackup((b) => !b); setCode(''); onClear(); }}>
          {t(backup ? 'auth.useCodeInstead' : 'auth.useBackupCode')}
        </Button>
      )}
    </div>
  );
}

interface MfaRequired { next: 'verify'; mfa_token: string; methods: { key: string; last_used_at: string | null }[]; default_method: string | null }
type LoginStage =
  | { k: 'creds' }
  | { k: 'verify'; mfa: string; methods: string[]; def: string }
  | { k: 'totp_setup'; info: SetupInfo }
  | { k: 'method_setup'; token: string }
  | { k: 'backup'; codes: string[]; token: string; mustChange: boolean };

export function LoginPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [stage, setStage] = useState<LoginStage>({ k: 'creds' });
  const [err, setErr] = useState('');
  const [busy, once] = useOnce();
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
      if (data.next === 'totp_setup') setStage({ k: 'totp_setup', info: data });
      else if (data.next === 'method_setup') setStage({ k: 'method_setup', token: data.setup_token });
      else {
        const m = data as MfaRequired;
        const keys = m.methods.map((x) => x.key);
        setStage({ k: 'verify', mfa: m.mfa_token, methods: keys.length ? keys : ['totp'], def: m.default_method ?? keys[0] ?? 'totp' });
      }
    } catch (x) {
      const c = errorCode(x);
      if (c === 'captcha_required' || c === 'captcha_failed' || needCaptcha) setNeedCaptcha(true);
      setErr(errorMessage(x, t)); // no_method_available: the message tells them to contact support
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };
  const post = (path: string, body: object) => once(async () => {
    setErr('');
    try {
      const { data } = await api.post<TokenOut>(path, body);
      await finish(data.access_token, !!data.must_change_password);
    } catch (x) {
      setErr(errorMessage(x, t));
    }
  });

  if (stage.k === 'backup') return <BackupCodes codes={stage.codes} onDone={() => void finish(stage.token, stage.mustChange)} />;
  if (stage.k === 'totp_setup') {
    return <TotpSetup info={stage.info} onDone={(tok, backup, must) => {
      if (backup?.length) setStage({ k: 'backup', codes: backup, token: tok, mustChange: must }); else void finish(tok, must);
    }} />;
  }
  if (stage.k === 'method_setup') {
    return (
      <div className="space-y-4">
        <div className="text-center"><HeaderIcon><Mail className="h-6 w-6" aria-hidden /></HeaderIcon><h1 className="text-2xl font-bold">{t('auth.emailCodeTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.methodSetupSub')}</p></div>
        <EmailCodeStep sendPath="/auth/method-setup/email-otp/send" sendBody={{ setup_token: stage.token }} error={err} disabled={busy}
          onCode={(c) => { if (c.length === 6) void post('/auth/method-setup/email-otp/confirm', { setup_token: stage.token, code: c }); }} />
      </div>
    );
  }
  if (stage.k === 'verify') {
    return (
      <div className="space-y-5">
        <div className="text-center"><HeaderIcon><ShieldCheck className="h-6 w-6" aria-hidden /></HeaderIcon><h1 className="text-2xl font-bold">{t('auth.verifyLoginTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.verifyLoginSub')}</p></div>
        <CodeEntry methods={stage.methods} initial={stage.def} busy={busy} error={err} onClear={() => setErr('')}
          sendBody={() => ({ purpose: 'login', mfa_token: stage.mfa })}
          onSubmit={(method, code) => void post('/auth/login/verify', { mfa_token: stage.mfa, method, code })} />
        <p className="text-center text-sm"><Link className="link inline-block py-1" to="/recover">{t('auth.lostAuthenticator')}</Link></p>
      </div>
    );
  }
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
/**
 * Never asks the server which methods an account has (that would tell anyone whether the account exists): it offers
 * every method that is switched on, plus a backup code. The email code is sent for, and the reset is made with,
 * exactly the identifier string that was typed (the server ties the code to it).
 */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const methodsQ = useVerificationMethods();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [method, setMethod] = useState('');
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, once] = useOnce();
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const enabled = (methodsQ.data ?? []).filter((m) => m.enabled).map((m) => m.key);
  const chosen = enabled.includes(method) ? method : (enabled[0] ?? '');
  useEffect(() => { setCode(''); }, [chosen, backup]);

  const okCode = backup ? code.trim().length >= 6 : code.length === 6;
  const ready = identifier.trim().length >= 3 && password.length >= 10 && okCode && (backup || !!chosen);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    void once(async () => {
      setErr('');
      try {
        await api.post('/auth/password/reset', { identifier, method: backup ? 'backup_code' : chosen, code: backup ? code.trim() : code, new_password: password }, captchaHeaders(captcha));
        nav('/login', { state: { reset: true } });
      } catch (x) {
        if (['captcha_required', 'captcha_failed'].includes(errorCode(x))) setNeedCaptcha(true);
        setErr(errorMessage(x, t));
        setCaptcha(null);
        setCaptchaKey((k) => k + 1);
      }
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div><h1 className="text-3xl font-bold">{t('auth.resetTitle')}</h1><p className="mt-1 text-sm text-muted-fg">{t('auth.resetSub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.identifier')}><Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required /></Field>
      <section className="space-y-3" aria-label={t('auth.resetMethod')}>
        <h2 className="font-semibold">{t('auth.resetMethod')}</h2>
        <MethodsGate>{(list) => (
          <>
            {!backup && <MethodCards methods={list} available={enabled} value={chosen} onChange={(k) => { setMethod(k); setErr(''); }} />}
            {backup ? (
              <Field label={t('auth.backupCodeLabel')}><Input autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} className="font-mono" /></Field>
            ) : chosen === 'email_otp' ? (
              <EmailCodeStep key={chosen} sendPath="/auth/email-otp/send" sendBody={{ purpose: 'password_reset', identifier }} onCode={setCode} disabled={identifier.trim().length < 3} />
            ) : chosen ? (
              <OtpInput value={code} onChange={setCode} label={t('auth.totpEnter')} />
            ) : null}
            {enabled.includes('totp') && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setBackup((b) => !b)}>{t(backup ? 'auth.useCodeInstead' : 'auth.useBackupCode')}</Button>
            )}
          </>
        )}</MethodsGate>
      </section>
      <Field label={t('auth.newPassword')} hint={t('auth.passwordHint')}><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} required /></Field>
      {needCaptcha && <Captcha key={captchaKey} onToken={setCaptcha} />}
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!ready}>{t('common.submit')}</Button>
      <p className="text-center text-sm"><Link className="link inline-flex items-center gap-1 py-1" to="/recover"><KeyRound className="h-4 w-4" aria-hidden />{t('auth.lostAuthenticator')}</Link></p>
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
