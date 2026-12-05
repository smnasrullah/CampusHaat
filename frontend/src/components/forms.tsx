import { clsx } from 'clsx';
import { Check, Circle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyButton } from '@/components/shared';
import { Alert, Button } from '@/components/ui';
import { errorCode, errorMessage, requestId, technicalDetail } from '@/lib/api';
import { passwordRules } from '@/lib/validate';

/** What went wrong with sending a form: a request that failed, or a message of our own. */
export type FormProblem = { error: unknown } | { text: string } | null;

/**
 * The banner of a form. Put it next to the button that was pressed; it also scrolls itself into view and takes focus,
 * so it can never sit unseen. A server problem carries its reference id, to select or copy; no connection offers retry.
 */
export function FormError({ problem, onRetry }: { problem: FormProblem; onRetry?: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!problem) return;
    if ('error' in problem) console.warn(`request failed: ${technicalDetail(problem.error)}`);
    ref.current?.scrollIntoView({ block: 'nearest' });
    ref.current?.focus({ preventScroll: true });
  }, [problem]);
  if (!problem) return null;
  const error = 'error' in problem ? problem.error : undefined;
  const code = error === undefined ? '' : errorCode(error);
  const server = code === 'server_error' || code === 'internal_error';
  const id = server ? requestId(error) : null;
  return (
    <div ref={ref} tabIndex={-1} className="scroll-m-24 rounded-[var(--radius)]">
      <Alert tone="danger" action={code === 'network' && onRetry && <Button type="button" size="sm" variant="secondary" onClick={onRetry}>{t('common.retry')}</Button>}>
        <p>{'text' in problem ? problem.text : server ? t('errors.server_error') : errorMessage(error, t)}</p>
        {id && (
          <p className="mt-1 flex flex-wrap items-center gap-2">
            <span>{t('common.reference')}:</span>
            <code className="select-all break-all font-semibold">{id}</code>
            <CopyButton text={id} />
          </p>
        )}
      </Alert>
    </div>
  );
}

const LEVELS = ['weak', 'weak', 'fair', 'good', 'strong'] as const;
const BAR = { weak: 'bg-danger', fair: 'bg-warn', good: 'bg-warn', strong: 'bg-success' };

/** The rules a new password must meet, each ticked as it is met, and a strength bar. */
export function PasswordMeter({ value }: { value: string }) {
  const { t } = useTranslation();
  const rules = passwordRules(value);
  const met = rules.filter((r) => r.ok).length;
  const level = LEVELS[met];
  return (
    <div className="mt-2 space-y-1.5 text-xs">
      <div className="flex gap-1" aria-hidden>{rules.map((r, i) => <span key={r.key} className={clsx('h-1.5 flex-1 rounded-full', value && i < met ? BAR[level] : 'bg-muted')} />)}</div>
      {value && <p role="status" className="font-medium">{t('auth.strength', { level: t(`auth.strengthLevel.${level}`) })}</p>}
      <ul className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
        {rules.map((r) => (
          <li key={r.key} className={clsx('flex items-center gap-1.5', r.ok ? 'text-success' : 'text-muted-fg')}>
            {r.ok ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span>{t(`auth.passwordRules.${r.key}`)}</span>
            <span className="sr-only">: {t(r.ok ? 'auth.ruleMet' : 'auth.ruleNotMet')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
