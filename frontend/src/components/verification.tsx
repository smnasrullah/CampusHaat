import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Mail, Smartphone, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';
import { api, errorMessage, retryAfter, type VerificationMethodInfo } from '@/lib/api';
import { Badge, Button } from './ui';
import { OtpInput } from './OtpInput';

/** The ways of verifying the UI has words and an icon for. A key the server lists that is not here is not shown. */
const KNOWN: Record<string, LucideIcon> = { totp: Smartphone, email_otp: Mail };

/** GET /auth/methods: every known method and whether the admin has it switched on. Rarely changes: cached for 5 minutes. */
export function useVerificationMethods() {
  return useQuery({
    queryKey: ['auth', 'methods'],
    queryFn: async () => (await api.get<{ methods: VerificationMethodInfo[] }>('/auth/methods')).data.methods,
    staleTime: 5 * 60_000,
  });
}

/**
 * Radio cards for choosing how to verify. `methods` is what the server lists; `available` is the subset it allows here
 * (for example the ones this person can use). A listed method that is switched off shows as a "coming soon" card that
 * cannot be chosen; one the server does not list, or does not allow here, is not shown at all.
 * Says that the phone number is not verified by SMS (unless `phoneNote` is false).
 */
export function MethodCards({ methods, available, value, onChange, phoneNote = true }: {
  methods: VerificationMethodInfo[]; available: string[]; value: string; onChange: (key: string) => void;
  /** The "phone is never verified by SMS" line; off where only a signed-in person's own methods are offered. */
  phoneNote?: boolean;
}) {
  const { t } = useTranslation();
  const group = useId();
  const shown = methods.filter((m) => KNOWN[m.key] && (!m.enabled || available.includes(m.key)));
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label={t('verify.chooseMethod')} className="grid gap-3">
        {shown.map((m) => {
          const Icon = KNOWN[m.key];
          const off = !m.enabled;
          return (
            <label
              key={m.key}
              aria-disabled={off || undefined}
              className={clsx(
                'card flex min-h-11 items-start gap-3 p-4 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
                off ? 'cursor-not-allowed opacity-60' : 'card-hover cursor-pointer has-[:checked]:border-primary has-[:checked]:bg-primary/10',
              )}
            >
              <input type="radio" name={group} value={m.key} className="sr-only" disabled={off} checked={!off && value === m.key} onChange={() => onChange(m.key)} />
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden /></span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{t(`verify.methods.${m.key}.title`)}</span>
                  {off && <Badge>{t('verify.comingSoon')}</Badge>}
                </span>
                <span className="mt-0.5 block text-sm text-muted-fg">{t(`verify.methods.${m.key}.desc`)}</span>
              </span>
            </label>
          );
        })}
      </div>
      {phoneNote && <p className="text-xs text-muted-fg">{t('verify.phoneNote')}</p>}
    </div>
  );
}

/**
 * "Email me a code": a Send button (nothing is ever sent by itself, so React's double effects cannot send twice),
 * a cooldown taken from the server's `resend_after` (or a 429's Retry-After), the six boxes, and a resend.
 * `onCode` gets the digits typed so far; the page decides when to verify (at 6 digits). `error` is the page's own
 * verify error, shown under the boxes. Failures of the send itself are shown here, translated by their code.
 */
export function EmailCodeStep({ sendPath, sendBody, onCode, error, disabled }: {
  sendPath: string; sendBody?: unknown; onCode: (code: string) => void; error?: string; disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const [code, setCode] = useState('');
  const [until, setUntil] = useState(0); // when the next send is allowed (ms since epoch)
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (!until) return;
    const tick = () => {
      const s = Math.ceil((until - Date.now()) / 1000);
      if (s <= 0) { setLeft(0); setUntil(0); } // the cleanup stops the timer
      else setLeft(s);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [until]);

  const wait = (seconds: number) => setUntil(Date.now() + seconds * 1000);
  const send = async () => {
    setBusy(true);
    setSendError('');
    try {
      const { data } = await api.post<{ resend_after: number }>(sendPath, sendBody ?? {});
      setSent(true);
      wait(data.resend_after);
    } catch (x) {
      setSendError(errorMessage(x, t));
      const s = retryAfter(x);
      if (s) wait(s);
    } finally {
      setBusy(false);
    }
  };
  const change = (v: string) => { setCode(v); onCode(v); };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-fg">{t(sent ? 'verify.codeSent' : 'verify.emailIntro')}</p>
      {sent && <OtpInput value={code} onChange={change} label={t('verify.codeLabel')} error={error} disabled={disabled} autoFocus />}
      {sendError && <p className="text-sm text-danger" role="alert">{sendError}</p>}
      <Button type="button" variant={sent ? 'secondary' : 'primary'} className="w-full" loading={busy} disabled={disabled || left > 0} onClick={send}>
        {left > 0 ? t('auth.resendIn', { n: num(left) }) : t(sent ? 'verify.resend' : 'verify.sendCode')}
      </Button>
    </div>
  );
}

/** GET /me/verification: the signed-in person's own ways of verifying (never a secret). */
export interface MyMethod { key: string; enabled: boolean; enrolled: boolean; enrolled_at: string | null; last_used_at: string | null }
export interface VerificationOverview { methods: MyMethod[]; email_verified: boolean; verified_via: string | null; backup_codes_left: number }

export function useMyVerification() {
  return useQuery({ queryKey: ['me', 'verification'], queryFn: async () => (await api.get<VerificationOverview>('/me/verification')).data });
}

/** Keys this person can prove themselves with right now: set up, switched on and known to the UI (totp first). */
export const usableMethods = (o: VerificationOverview | undefined): string[] =>
  (o?.methods ?? []).filter((m) => m.enrolled && m.enabled && KNOWN[m.key]).map((m) => m.key).sort((a, b) => (a === 'totp' ? -1 : b === 'totp' ? 1 : 0));

/**
 * A code from one of `choices` (the person's own methods), for a sensitive action. More than one choice: radio cards;
 * one: a line naming it. The authenticator gives six boxes; Gmail sends a `sensitive_action` code only when asked.
 * The parent keeps `method` and `code`, and clears the code when the method changes.
 */
export function StepUpProof({ choices, method, onMethod, code, onCode, error, disabled }: {
  choices: string[]; method: string; onMethod: (key: string) => void; code: string; onCode: (code: string) => void; error?: string; disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (!choices.length) return <p className="text-sm text-danger" role="alert">{t('security.noProof')}</p>;
  return (
    <div className="space-y-3">
      {choices.length > 1
        ? <MethodCards methods={choices.map((key) => ({ key, enabled: true }))} available={choices} value={method} onChange={onMethod} phoneNote={false} />
        : null}
      <p className="text-sm font-medium">{t('security.confirmWith', { method: t(`verify.methods.${method}.title`) })}</p>
      {method === 'email_otp'
        ? <EmailCodeStep key="email" sendPath="/me/verification/email-otp/send" sendBody={{ purpose: 'sensitive_action' }} onCode={onCode} error={error} disabled={disabled} />
        : <OtpInput key="totp" value={code} onChange={onCode} label={t('auth.totpEnter')} error={error} disabled={disabled} />}
    </div>
  );
}
