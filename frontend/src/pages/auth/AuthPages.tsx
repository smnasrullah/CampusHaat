import { QRCodeSVG } from 'qrcode.react';
import { Download, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useController, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Captcha, captchaHeaders, useAuthConfig } from '@/components/Captcha';
import { FormError, PasswordMeter, type FormProblem } from '@/components/forms';
import { OtpInput } from '@/components/OtpInput';
import { CopyButton, DistrictSelect, InstitutionPicker } from '@/components/shared';
import { Alert, Button, Field, Input, Loading, Select, Textarea } from '@/components/ui';
import { EmailCodeStep, MethodCards, useVerificationMethods } from '@/components/verification';
import { num } from '@/i18n';
import { useDistricts, useLocalName } from '@/lib/hooks';
import { api, errorCode, errorMessage, fieldErrors } from '@/lib/api';
import { safeNext, withNext } from '@/lib/safeNext';
import { completeLogin } from '@/lib/session';
import { toast } from '@/lib/toast';
import { isBdPhone, isEmail, isStrongPassword } from '@/lib/validate';
import type { TFunction } from 'i18next';
import { HOME, LOGIN_PATH, REGISTER_PATH, needsOnboarding, useAuth, type AccountType } from '@/store/auth';

export interface SetupInfo { setup_token: string; totp_uri: string; totp_secret: string }
interface TokenOut { access_token: string; must_change_password?: boolean; backup_codes?: string[] | null; replaced_account_type?: AccountType | null }

/** An account type that signs up by itself (admins are created by an admin). */
export type JoinType = Exclude<AccountType, 'admin'>;

/** This sign-in ended the browser's session of another account: say which one, once. */
function announceReplaced(t: TFunction, replaced?: AccountType | null) {
  if (replaced) toast.success(t('join.signedOutOther', { type: t(`role.${replaced}`) }));
}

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
interface RegForm {
  email: string; phone: string; password: string; full_name: string; accept_terms: boolean;
  profession: string; department: string; batch_year: string; // user
  vehicle: string; base_area_id: string; address: string; // delivery
  shop_name: string; shop_address: string; area_id: string; trade_license: string; // shop
}
interface Reg { token: string; methods: string[] }
type TotpInfo = { totp_uri: string; totp_secret: string };

/** The sign-up fields in the order they are on screen: the first one with a problem gets the focus. */
const REG_FIELDS = [
  'full_name', 'email', 'phone', 'password', 'batch_year', 'institution_id', 'department',
  'vehicle', 'base_area_id', 'service_area_ids', 'address', 'shop_name', 'shop_address', 'area_id', 'trade_license', 'accept_terms',
] as const;
type RegField = (typeof REG_FIELDS)[number];
const isRegField = (f: string): f is RegField => (REG_FIELDS as readonly string[]).includes(f);
/** Refusals that are about one field (the server's codes). */
const FIELD_OF: Record<string, RegField> = { weak_password: 'password', invalid_phone: 'phone', unknown_institution: 'institution_id' };
/** The server names nested fields by their place in the body (delivery.address, shop.name): the form's own names. */
const SERVER_FIELD: Record<string, RegField> = Object.fromEntries([
  ...(['vehicle', 'base_area_id', 'service_area_ids', 'address'] as const).map((f) => [['delivery', f].join('.'), f]),
  ...([['name', 'shop_name'], ['address', 'shop_address'], ['area_id', 'area_id'], ['trade_license', 'trade_license']] as const).map(([f, mine]) => [['shop', f].join('.'), mine]),
]);
/** The parts of the form only one account type has. */
const TYPE_FIELDS: Record<JoinType, readonly RegField[]> = {
  user: ['batch_year', 'institution_id', 'department'],
  delivery: ['vehicle', 'base_area_id', 'service_area_ids', 'address'],
  shop: ['shop_name', 'shop_address', 'area_id', 'trade_license'],
};
function focusFirst(bad: readonly string[]) {
  const first = REG_FIELDS.find((f) => bad.includes(f));
  const el = first ? document.getElementById(`reg-${first}`) : null;
  el?.scrollIntoView({ block: 'center' });
  el?.focus({ preventScroll: true }); // on the university this opens its list right there
}
const lengthProblem = (v: string, min: number, max: number) => {
  const n = [...v.trim()].length;
  return n === 0 ? 'required' : n < min ? 'too_short' : n > max ? 'too_long' : true;
};
const batchOk = (v: string) => !v || (Number.isInteger(Number(v)) && Number(v) >= 1990 && Number(v) <= 2100) || 'batch_year';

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
      announceReplaced(t, data.replaced_account_type);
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

/** The districts a courier serves: a row of toggles (the base district is always served). */
function ServedDistricts({ value, onChange, base }: { value: string[]; onChange: (ids: string[]) => void; base: string }) {
  const { data: districts = [] } = useDistricts();
  const local = useLocalName();
  return (
    <div id="reg-service_area_ids" tabIndex={-1} className="flex max-h-56 flex-wrap gap-2 overflow-auto rounded-ui-md border border-field-border p-3">
      {districts.map((d) => {
        const on = d.id === base || value.includes(d.id);
        return <button type="button" key={d.id} className="chip" aria-pressed={on} disabled={d.id === base} onClick={() => onChange(on ? value.filter((x) => x !== d.id) : [...value, d.id])}>{local(d)}</button>;
      })}
    </div>
  );
}

export function RegisterPage({ type = 'user' }: { type?: JoinType }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const next = sp.get('next');
  // a student / teacher goes straight in; a courier or a shop goes on to the NID and the admin's approval
  const toKyc = () => nav(type === 'user' ? safeNext(next) ?? HOME.user : `/${type}/onboarding`);
  const [served, setServed] = useState<string[]>([]);
  const [step, setStep] = useState<'form' | 'choose' | 'proof' | 'backup'>('form');
  const [reg, setReg] = useState<Reg | null>(null);
  const [method, setMethod] = useState('');
  const [totp, setTotp] = useState<TotpInfo | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [institution, setInstitution] = useState<string | null>(null);
  const [institutionBad, setInstitutionBad] = useState(false); // the picker is not a react-hook-form field
  const [problem, setProblem] = useState<FormProblem>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [chooseErr, setChooseErr] = useState('');
  const [choosing, onceChoose] = useOnce();
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const cfg = useAuthConfig();
  const methodsQ = useVerificationMethods();
  const emailOn = !!methodsQ.data?.some((m) => m.key === 'email_otp' && m.enabled);
  const { register, handleSubmit, setError, control, formState: { errors, isSubmitting } } = useForm<RegForm>({
    defaultValues: { profession: 'student', password: '', vehicle: 'motorbike', base_area_id: '', area_id: '' }, mode: 'onTouched', shouldFocusError: false,
  });
  const base = useWatch({ control, name: 'base_area_id' });
  // district pickers: the <select> itself is the Field's child, so the label names it
  const district = { validate: (v: string) => !!v || 'required' };
  const baseField = useController({ control, name: 'base_area_id', rules: type === 'delivery' ? district : {} }).field;
  const areaField = useController({ control, name: 'area_id', rules: type === 'shop' ? district : {} }).field;
  const password = useWatch({ control, name: 'password' });
  type FormField = Exclude<RegField, 'institution_id' | 'service_area_ids'>;
  const fieldError = (f: FormField) => (errors[f] ? t(`fieldErrors.${errors[f]?.message || 'invalid'}`) : undefined);
  const mine = (f: string) => !(Object.values(TYPE_FIELDS).flat() as string[]).includes(f) || TYPE_FIELDS[type].includes(f as RegField);

  const restart = (msg: string) => { setProblem({ text: msg }); setReg(null); setTotp(null); setMethod(''); setStep('form'); };
  /** A reclaimed Gmail address may only sign up by an emailed code: say so and switch to it. */
  const needsEmail = (x: unknown) => {
    if (errorCode(x) !== 'email_verification_required' || !reg?.methods.includes('email_otp')) return false;
    setChooseErr(errorMessage(x, t));
    setMethod('email_otp');
    setStep('choose');
    return true;
  };

  /** Shows each refusal under its field; whatever is about no field on this page goes into the banner. */
  const refused = (x: unknown) => {
    const about = FIELD_OF[errorCode(x)];
    const listed = (about ? [{ field: about as string, code: errorCode(x) }] : fieldErrors(x)).map((e) => ({ ...e, field: SERVER_FIELD[e.field] ?? e.field }));
    const shown = listed.filter((e) => isRegField(e.field) && mine(e.field) && e.field !== 'service_area_ids');
    for (const e of shown) {
      const code = e.field === 'batch_year' && e.code === 'out_of_range' ? 'batch_year' : e.code;
      if (e.field === 'institution_id') setInstitutionBad(true);
      else setError(e.field as FormField, { type: 'server', message: code });
    }
    if (shown.length && shown.length === listed.length) setTimeout(() => focusFirst(shown.map((e) => e.field)));
    else setProblem({ error: x });
  };

  const body = (v: RegForm) => {
    const common = { account_type: type, email: v.email, phone: v.phone, password: v.password, full_name: v.full_name, accept_terms: v.accept_terms, language: i18n.language === 'en' ? 'en' : 'bn' };
    if (type === 'delivery') {
      return { ...common, delivery: { vehicle: v.vehicle, base_area_id: v.base_area_id, address: v.address.trim(), service_area_ids: [v.base_area_id, ...served.filter((d) => d !== v.base_area_id)] } };
    }
    if (type === 'shop') {
      return { ...common, shop: { name: v.shop_name.trim(), address: v.shop_address.trim(), area_id: v.area_id, trade_license: v.trade_license.trim() || null } };
    }
    return { ...common, profession: v.profession, batch_year: v.batch_year ? Number(v.batch_year) : null, department: v.department.trim() || null, institution_id: institution };
  };

  const onSubmit = async (v: RegForm) => {
    setProblem(null);
    if (type === 'user' && !institution) {
      setInstitutionBad(true);
      focusFirst(['institution_id']);
      return;
    }
    try {
      const { data } = await api.post<{ registration_token: string; methods: string[] }>('/auth/register', body(v), captchaHeaders(captcha));
      setReg({ token: data.registration_token, methods: data.methods });
      setMethod(data.methods.length === 1 ? data.methods[0] : ''); // one way only: chosen for them, but still shown
      setChooseErr('');
      setStep('choose');
    } catch (x) {
      refused(x);
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };
  const onInvalid = (bad: object) => {
    setProblem(null);
    const noUniversity = type === 'user' && !institution;
    if (noUniversity) setInstitutionBad(true);
    focusFirst([...Object.keys(bad), ...(noUniversity ? ['institution_id'] : [])]);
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

  if (step === 'backup') return <BackupCodes codes={codes} onDone={toKyc} />;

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
            if (backup?.length) { setCodes(backup); setStep('backup'); } else toKyc();
          }} />
          : <RegisterEmailProof reg={reg} onDone={toKyc} onExpired={restart} />}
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
    <form ref={formRef} noValidate onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-4">
      <div><h1 className="text-3xl font-bold">{t(type === 'user' ? 'auth.registerTitle' : `join.${type}.registerTitle`)}</h1><StepNote n={1} /></div>
      <Field label={t('auth.fullName')} error={fieldError('full_name')}>
        <Input id="reg-full_name" {...register('full_name', { validate: (v = '') => lengthProblem(v, 2, 120) })} autoComplete="name" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('auth.email')} error={fieldError('email')}>
          <Input id="reg-email" type="email" {...register('email', { validate: (v = '') => (!v.trim() ? 'required' : isEmail(v) || 'invalid_email') })} autoComplete="email" />
        </Field>
        <Field label={t('auth.phone')} hint={t('verify.phoneNote')} error={fieldError('phone')}>
          <Input id="reg-phone" type="tel" placeholder="01XXXXXXXXX" {...register('phone', { validate: (v = '') => (!v.trim() ? 'required' : isBdPhone(v) || 'invalid_phone') })} autoComplete="tel" />
        </Field>
      </div>
      <div>
        <Field label={t('auth.password')} error={fieldError('password')}>
          <Input id="reg-password" type="password" {...register('password', { validate: (v = '') => (!v ? 'required' : isStrongPassword(v) || 'weak_password') })} autoComplete="new-password" />
        </Field>
        <PasswordMeter value={password ?? ''} />
      </div>
      {type === 'user' && <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('auth.profession')}>
            <Select {...register('profession')}><option value="student">{t('auth.student')}</option><option value="teacher">{t('auth.teacher')}</option></Select>
          </Field>
          <Field label={t('auth.batch')} error={fieldError('batch_year')}><Input id="reg-batch_year" type="number" inputMode="numeric" {...register('batch_year', { validate: batchOk })} placeholder="2022" /></Field>
        </div>
        <Field label={t('auth.university')} error={institutionBad ? t('auth.chooseUniversity') : undefined}>
          <InstitutionPicker id="reg-institution_id" value={institution} onChange={(v) => { setInstitution(v); setInstitutionBad(false); }} />
        </Field>
        <Field label={t('auth.department')} error={fieldError('department')}><Input id="reg-department" {...register('department', { validate: (v = '') => [...v.trim()].length <= 120 || 'too_long' })} /></Field>
      </>}
      {type === 'delivery' && <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('delivery.vehicle')} error={fieldError('vehicle')}>
            <Select id="reg-vehicle" {...register('vehicle', { required: 'required' })}>{['walk', 'bicycle', 'motorbike', 'van'].map((k) => <option key={k} value={k}>{t(`delivery.vehicles.${k}`)}</option>)}</Select>
          </Field>
          <Field label={t('delivery.baseArea')} error={fieldError('base_area_id')}>
            <DistrictSelect id="reg-base_area_id" value={baseField.value} onChange={baseField.onChange} onBlur={baseField.onBlur} />
          </Field>
        </div>
        <Field label={t('delivery.serviceAreas')} hint={t('join.delivery.servedHint')} group>
          <ServedDistricts value={served} onChange={setServed} base={base} />
        </Field>
        <Field label={t('delivery.address')} hint={t('delivery.addressHint')} error={fieldError('address')}>
          <Textarea id="reg-address" rows={2} {...register('address', { validate: (v = '') => lengthProblem(v, 8, 500) })} autoComplete="street-address" />
        </Field>
      </>}
      {type === 'shop' && <>
        <Field label={t('shop.name')} error={fieldError('shop_name')}><Input id="reg-shop_name" {...register('shop_name', { validate: (v = '') => lengthProblem(v, 2, 160) })} autoComplete="organization" /></Field>
        <Field label={t('shop.address')} error={fieldError('shop_address')}>
          <Textarea id="reg-shop_address" rows={2} {...register('shop_address', { validate: (v = '') => lengthProblem(v, 8, 500) })} autoComplete="street-address" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('join.shop.district')} error={fieldError('area_id')}>
            <DistrictSelect id="reg-area_id" value={areaField.value} onChange={areaField.onChange} onBlur={areaField.onBlur} />
          </Field>
          <Field label={t('shop.license')} hint={t('common.optional')} error={fieldError('trade_license')}>
            <Input id="reg-trade_license" {...register('trade_license', { validate: (v = '') => [...v.trim()].length <= 60 || 'too_long' })} />
          </Field>
        </div>
      </>}
      <div>
        <label className="flex min-h-11 items-start gap-2 text-sm">
          <input id="reg-accept_terms" type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" aria-invalid={errors.accept_terms ? true : undefined}
            aria-describedby={errors.accept_terms ? 'reg-accept_terms-note' : undefined} {...register('accept_terms', { validate: (v) => v || 'terms' })} />
          {t('auth.terms')}
        </label>
        <p className="flex gap-4 pl-7 text-sm"><Link className="link underline" to="/terms" target="_blank">{t('legal.terms')}</Link><Link className="link underline" to="/privacy" target="_blank">{t('legal.privacy')}</Link></p>
        {errors.accept_terms && <p id="reg-accept_terms-note" className="text-xs text-danger" role="alert">{t('fieldErrors.terms')}</p>}
      </div>
      <Captcha key={captchaKey} onToken={setCaptcha} />
      <FormError problem={problem} onRetry={() => formRef.current?.requestSubmit()} />
      <Button type="submit" size="lg" className="w-full" loading={isSubmitting} disabled={cfg.data?.captcha === 'turnstile' && !captcha}>{t('auth.createAccount')}</Button>
      <p className="text-center text-sm text-muted-fg">{t('auth.haveAccount')} <Link className="link underline" to={withNext(LOGIN_PATH[type], next)}>{t('nav.login')}</Link></p>
      <p className="text-center text-sm"><Link className="link inline-block py-1" to="/join">{t('join.otherTypes')}</Link></p>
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

/** "Are you a delivery man? Log in here": the sign-in pages of the other account types. */
function OtherLogins({ type }: { type: AccountType }) {
  const { t } = useTranslation();
  const others = (['user', 'delivery', 'shop'] as const).filter((k) => k !== type);
  return (
    <ul className="space-y-1 border-t border-border pt-4 text-center text-sm">
      {others.map((k) => <li key={k}><Link className="link inline-block py-1" to={LOGIN_PATH[k]}>{t(`join.${k}.loginHere`)}</Link></li>)}
    </ul>
  );
}

/** The admin's words about a refused NID (sent only after the right password). Other closing notes are internal. */
function nidReason(x: unknown): string {
  const message = (x as { response?: { data?: { detail?: { message?: string } } } }).response?.data?.detail?.message ?? '';
  return message.startsWith('NID rejected: ') ? message.slice('NID rejected: '.length) : '';
}

export function LoginPage({ type = 'user' }: { type?: AccountType }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [stage, setStage] = useState<LoginStage>({ k: 'creds' });
  const [err, setErr] = useState('');
  const [closed, setClosed] = useState<string | null>(null); // why a closed account was closed ('' = nothing to show)
  const [busy, once] = useOnce();
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<{ identifier: string; password: string }>();

  const finish = async (token: string, mustChange: boolean, replaced?: AccountType | null) => {
    const me = await completeLogin(token);
    announceReplaced(t, replaced);
    if (mustChange) return nav('/change-password');
    if (me && needsOnboarding(me)) return nav(`/${me.account_type}/onboarding`);
    nav(safeNext(sp.get('next')) ?? HOME[me?.account_type ?? type]);
  };

  const creds = async (v: { identifier: string; password: string }) => {
    setErr('');
    setClosed(null);
    try {
      const { data } = await api.post('/auth/login', { ...v, account_type: type }, captchaHeaders(captcha));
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
      if (c === 'account_closed') setClosed(nidReason(x));
      setCaptcha(null);
      setCaptchaKey((k) => k + 1);
    }
  };
  const post = (path: string, body: object) => once(async () => {
    setErr('');
    try {
      const { data } = await api.post<TokenOut>(path, body);
      await finish(data.access_token, !!data.must_change_password, data.replaced_account_type);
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
        {type !== 'admin' && <p className="text-center text-sm"><Link className="link inline-block py-1" to={type === 'user' ? '/recover' : `/recover?type=${type}`}>{t('auth.lostAuthenticator')}</Link></p>}
      </div>
    );
  }
  return (
    <form onSubmit={handleSubmit(creds)} className="space-y-4">
      <h1 className="text-3xl font-bold">{t(type === 'user' ? 'auth.loginTitle' : `join.${type}.loginTitle`)}</h1>
      {err && (
        <Alert tone="danger">
          {err}
          {closed && <span className="mt-1 block">{t('onboarding.reason', { reason: closed })}</span>}
          {closed !== null && <Link className="link mt-1 block underline" to="/help">{t('onboarding.askReopen')}</Link>}
        </Alert>
      )}
      <Field label={t('auth.identifier')}><Input {...register('identifier', { required: true })} autoComplete="username" autoFocus /></Field>
      <Field label={t('auth.password')}><Input type="password" {...register('password', { required: true })} autoComplete="current-password" /></Field>
      <div className="text-right text-sm"><Link className="link inline-block py-1" to={type === 'user' ? '/forgot' : `/forgot?type=${type}`}>{t('auth.forgot')}</Link></div>
      {needCaptcha && <Captcha key={captchaKey} onToken={setCaptcha} />}
      <Button size="lg" className="w-full" loading={isSubmitting}>{t('nav.login')}</Button>
      {type !== 'admin' && <p className="text-center text-sm text-muted-fg">{t('auth.noAccount')} <Link className="link underline" to={withNext(REGISTER_PATH[type], sp.get('next'))}>{t('nav.register')}</Link></p>}
      {type !== 'admin' && <OtherLogins type={type} />}
    </form>
  );
}

// ------------------------------------------------------------ Forgot password
/**
 * Never asks the server which methods an account has (that would tell anyone whether the account exists): it offers
 * every method that is switched on, plus a backup code. The email code is sent for, and the reset is made with,
 * exactly the identifier string that was typed (the server ties the code to it).
 */
/** ?type=delivery|shop|admin on the reset and recovery pages: which of the person's accounts it is about. */
export function useAccountTypeParam(): AccountType {
  const [sp] = useSearchParams();
  const v = sp.get('type');
  return v === 'delivery' || v === 'shop' || v === 'admin' ? v : 'user';
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const type = useAccountTypeParam();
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
        await api.post('/auth/password/reset', { identifier, account_type: type, method: backup ? 'backup_code' : chosen, code: backup ? code.trim() : code, new_password: password }, captchaHeaders(captcha));
        nav(LOGIN_PATH[type], { state: { reset: true } });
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
              <EmailCodeStep key={chosen} sendPath="/auth/email-otp/send" sendBody={{ purpose: 'password_reset', identifier, account_type: type }} onCode={setCode} disabled={identifier.trim().length < 3} />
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
      {type !== 'admin' && <p className="text-center text-sm"><Link className="link inline-flex items-center gap-1 py-1" to={type === 'user' ? '/recover' : `/recover?type=${type}`}><KeyRound className="h-4 w-4" aria-hidden />{t('auth.lostAuthenticator')}</Link></p>}
      <p className="text-center text-sm"><Link className="link inline-block py-1" to={LOGIN_PATH[type]}>{t('common.back')}</Link></p>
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
      nav(LOGIN_PATH[useAuth.getState().me?.account_type ?? 'user'], { replace: true });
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
