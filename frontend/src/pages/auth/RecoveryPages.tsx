import { KeyRound, MailQuestion, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Captcha, captchaHeaders, useAuthConfig } from '@/components/Captcha';
import { OtpInput } from '@/components/OtpInput';
import { CopyButton } from '@/components/shared';
import { Alert, Button, Field, Input, Loading } from '@/components/ui';
import { useVerificationMethods } from '@/components/verification';
import { api, errorCode, errorMessage } from '@/lib/api';
import { completeLogin } from '@/lib/session';
import { BackupCodes, TotpSetup, useAccountTypeParam, type SetupInfo } from '@/pages/auth/AuthPages';
import { HOME, LOGIN_PATH } from '@/store/auth';

const Icon = ({ children }: { children: React.ReactNode }) => <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">{children}</div>;
const BackToLogin = () => {
  const { t } = useTranslation();
  return <p className="text-center text-sm"><Link className="link inline-block py-1" to={LOGIN_PATH[useAccountTypeParam()]}>{t('nav.login')}</Link></p>;
};

/**
 * The recovery key: from an emailed link (?t=), handed over by the start page (router state, never the URL), or typed
 * by the person (Gmail codes off: the key was shown once at the start and they kept it).
 */
function useRecoveryToken() {
  const [sp] = useSearchParams();
  const loc = useLocation();
  const given = sp.get('t') ?? (loc.state as { token?: string } | null)?.token ?? '';
  const [typed, setTyped] = useState('');
  return { given, token: given || typed.trim(), typed, setTyped };
}

function TokenField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return <Field label={t('auth.recoverTokenLabel')} hint={t('auth.recoverTokenHint')}><Input value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono" required minLength={20} /></Field>;
}

/** Lost every way of verifying AND no backup code left. */
export function RecoverStartPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const cfg = useAuthConfig();
  const [sent, setSent] = useState<{ token: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const type = useAccountTypeParam();
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ identifier: string }>();
  const submit = async (v: { identifier: string }) => {
    setErr('');
    try {
      const { data } = await api.post<{ status: string; recovery_token?: string }>('/auth/recovery/start', { ...v, account_type: type }, captchaHeaders(captcha));
      setSent({ token: data.recovery_token ?? null });
    } catch (x) { setErr(errorMessage(x, t)); setCaptcha(null); setCaptchaKey((k) => k + 1); }
  };
  if (sent?.token) {
    const token = sent.token;
    return (
      <div className="space-y-5">
        <div className="text-center"><Icon><KeyRound className="h-6 w-6" aria-hidden /></Icon><h1 className="text-2xl font-bold">{t('auth.recoverTokenTitle')}</h1></div>
        <Alert tone="warn">{t('auth.recoverTokenKeep')}</Alert>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/50 p-3">
          <code className="min-w-0 select-all break-all font-mono text-sm">{token}</code>
          <CopyButton text={token} />
        </div>
        <Button size="lg" className="w-full" onClick={() => nav(`/recover/verify?type=${type}`, { state: { token } })}>{t('auth.continue')}</Button>
        <BackToLogin />
      </div>
    );
  }
  if (sent) return <div className="space-y-5"><Alert tone="success">{t('auth.recoverSent')}</Alert><BackToLogin /></div>;
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div className="text-center"><Icon><KeyRound className="h-6 w-6" aria-hidden /></Icon><h1 className="text-2xl font-bold">{t('auth.recoverTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.recoverSub')}</p></div>
      <Alert tone="primary">{t('auth.recoverBackupFirst')}</Alert>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.identifier')}><Input {...register('identifier', { required: true })} autoComplete="username" /></Field>
      <Captcha key={captchaKey} onToken={setCaptcha} />
      <Button size="lg" className="w-full" loading={isSubmitting} disabled={cfg.data?.captcha === 'turnstile' && !captcha}>{t('common.submit')}</Button>
      <p className="text-center text-sm"><Link className="link inline-block py-1" to="/recover/complete">{t('auth.recoverFinishLink')}</Link></p>
      <BackToLogin />
    </form>
  );
}

interface VerifyForm { nid_number: string; password: string }

export function RecoverVerifyPage() {
  const { t } = useTranslation();
  const key = useRecoveryToken();
  const fromLink = !!new URLSearchParams(useLocation().search).get('t');
  // a user account has no NID; from an emailed link the type is not known, so the NID is asked as optional
  const type = new URLSearchParams(useLocation().search).get('type');
  const askNid = type !== 'user';
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<VerifyForm>();
  const submit = async (v: VerifyForm) => {
    setErr('');
    const nid = askNid ? v.nid_number.trim() : '';
    try { await api.post('/auth/recovery/verify', { token: key.token, nid_number: nid || null, password: v.password }); setDone(true); } catch (x) { setErr(errorMessage(x, t)); }
  };
  if (done) {
    return (
      <div className="space-y-5">
        <Alert tone="success">{t('auth.recoverSubmitted')}</Alert>
        {!fromLink && <Alert tone="warn">{t('auth.recoverKeepKey')}</Alert>}
        <BackToLogin />
      </div>
    );
  }
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div><h1 className="text-2xl font-bold">{t('auth.recoverVerifyTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.recoverVerifySub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      {!key.given && <TokenField value={key.typed} onChange={key.setTyped} />}
      {askNid && (
        <Field label={t('auth.nidNumber')} hint={t('auth.nidOnlyCourierShop')}>
          <Input inputMode="numeric" autoComplete="off" {...register('nid_number', { required: type === 'delivery' || type === 'shop', minLength: 10 })} />
        </Field>
      )}
      <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" {...register('password', { required: true })} /></Field>
      <Button size="lg" className="w-full" loading={isSubmitting} disabled={key.token.length < 20}>{t('common.submit')}</Button>
    </form>
  );
}

/** After admin approval and the cool-off: recovery key + password -> new authenticator -> new backup codes. */
export function RecoverCompletePage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const key = useRecoveryToken();
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ password: string }>();
  const submit = async (v: { password: string }) => {
    setErr('');
    try { setInfo((await api.post<SetupInfo>('/auth/recovery/complete', { password: v.password, token: key.token })).data); } catch (x) { setErr(errorMessage(x, t)); }
  };
  const [home, setHome] = useState(HOME.user);
  if (codes) return <BackupCodes codes={codes} onDone={() => nav(home)} />;
  if (info) {
    return <TotpSetup info={info} confirmPath="/auth/totp/reenrol/confirm" onDone={async (tok, backup) => {
      const me = await completeLogin(tok);
      if (me) setHome(HOME[me.account_type]);
      setCodes(backup ?? []);
    }} />;
  }
  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div><h1 className="text-2xl font-bold">{t('auth.recoverCompleteTitle')}</h1><p className="mt-2 text-sm text-muted-fg">{t('auth.recoverCompleteSub')}</p></div>
      {err && <Alert tone="danger">{err}</Alert>}
      {!key.given && <TokenField value={key.typed} onChange={key.setTyped} />}
      <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" {...register('password', { required: true })} /></Field>
      <Button size="lg" className="w-full" loading={isSubmitting} disabled={key.token.length < 20}>{t('auth.continue')}</Button>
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
      <Icon><ShieldAlert className="h-6 w-6" aria-hidden /></Icon>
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

// ------------------------------------------------------------- Gmail reclaim
/**
 * "Someone signed up with my Gmail and never confirmed it": prove the mailbox with a code, then an admin decides.
 * Every address gets the same answers (the server says nothing about who holds it). Needs Gmail codes switched on.
 */
export function ClaimEmailPage() {
  const { t } = useTranslation();
  const cfg = useAuthConfig();
  const methodsQ = useVerificationMethods();
  const [stage, setStage] = useState<'form' | 'code' | 'done' | 'off'>('form');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  const head = (
    <div className="text-center"><Icon><MailQuestion className="h-6 w-6" aria-hidden /></Icon><h1 className="text-2xl font-bold">{t('auth.claimTitle')}</h1></div>
  );
  if (methodsQ.isPending) return <div className="space-y-5">{head}<Loading rows={2} className="h-20" /></div>;
  const on = !!methodsQ.data?.some((m) => m.key === 'email_otp' && m.enabled);
  if (!on || stage === 'off') return <div className="space-y-5">{head}<Alert tone="primary">{t('auth.claimUnavailable')}</Alert><BackToLogin /></div>;
  if (stage === 'done') return <div className="space-y-5">{head}<Alert tone="success">{t('auth.claimPending')}</Alert><BackToLogin /></div>;

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api.post('/auth/email-claim/start', { email: email.trim() }, captchaHeaders(captcha));
      setCode('');
      setStage('code');
    } catch (x) {
      if (errorCode(x) === 'method_disabled') setStage('off');
      else setErr(errorMessage(x, t));
    } finally {
      setBusy(false);
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };
  const verify = async (c: string) => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      await api.post('/auth/email-claim/verify', { email: email.trim(), code: c });
      setStage('done');
    } catch (x) {
      if (errorCode(x) === 'method_disabled') setStage('off');
      else setErr(errorMessage(x, t));
    } finally { setBusy(false); }
  };

  if (stage === 'code') {
    return (
      <div className="space-y-5">
        {head}
        <p className="text-sm text-muted-fg">{t('verify.codeSent')}</p>
        <OtpInput value={code} onChange={(v) => { setCode(v); if (v.length === 6) void verify(v); }} label={t('verify.codeLabel')} error={err} disabled={busy} autoFocus />
        <Button type="button" variant="secondary" className="w-full" onClick={() => { setErr(''); setStage('form'); }}>{t('verify.resend')}</Button>
        <BackToLogin />
      </div>
    );
  }
  return (
    <form onSubmit={start} noValidate className="space-y-4">
      {head}
      <p className="text-sm text-muted-fg">{t('auth.claimSub')}</p>
      {err && <Alert tone="danger">{err}</Alert>}
      <Field label={t('auth.email')}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></Field>
      <Captcha key={captchaKey} onToken={setCaptcha} />
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!email.includes('@') || (cfg.data?.captcha === 'turnstile' && !captcha)}>{t('verify.sendCode')}</Button>
      <BackToLogin />
    </form>
  );
}
