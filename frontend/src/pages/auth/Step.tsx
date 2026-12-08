import { clsx } from 'clsx';
import { Check, Clock, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type StepState = 'done' | 'now' | 'waiting' | 'blocked' | 'later';
const MARK: Record<StepState, typeof Check> = { done: Check, now: Clock, waiting: Clock, blocked: X, later: Clock };

/** One step of a short numbered tracker (an <ol>). */
export function Step({ n, state, title, children }: { n: number; state: StepState; title: string; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const Mark = MARK[state];
  return (
    <li className="relative flex gap-4 pb-6 last:pb-0" aria-current={state === 'now' ? 'step' : undefined}>
      <span aria-hidden className={clsx(
        'z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 text-sm font-bold',
        state === 'done' && 'border-success bg-success text-success-fg',
        (state === 'now' || state === 'waiting') && 'border-primary bg-primary-soft text-primary',
        state === 'blocked' && 'border-danger bg-danger text-danger-fg',
        state === 'later' && 'border-border bg-card text-muted-fg',
      )}>{state === 'later' ? n : <Mark className="h-4 w-4" />}</span>
      <div className="min-w-0 flex-1 pt-1">
        <h2 className="font-semibold">{title} <span className="sr-only">({t(`onboarding.state.${state}`)})</span></h2>
        {children}
      </div>
    </li>
  );
}
