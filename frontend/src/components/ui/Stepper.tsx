import { clsx } from 'clsx';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';

/** Steps of a flow (checkout, order tracking). The line fills by transform only. `current` counts from 0. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const { t } = useTranslation();
  const progress = steps.length > 1 ? Math.min(1, Math.max(0, current / (steps.length - 1))) : 0;
  return (
    <div className="relative">
      <div className="absolute left-4 right-4 top-4 h-0.5 bg-border" aria-hidden>
        <div className="h-full origin-left bg-primary transition-transform duration-standard ease-standard" style={{ transform: `scaleX(${progress})` }} />
      </div>
      <ol className="relative flex justify-between gap-2">
        {steps.map((label, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo';
          return (
            <li key={label} aria-current={state === 'current' ? 'step' : undefined} className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center first:items-start first:text-left last:items-end last:text-right">
              <span className={clsx('grid h-8 w-8 place-items-center rounded-full text-sm font-semibold transition-colors duration-quick',
                state === 'todo' ? 'border border-field-border/60 bg-card text-muted-fg' : 'bg-primary text-primary-fg')}>
                {state === 'done' ? <Check className="h-4 w-4" aria-hidden /> : num(i + 1)}
              </span>
              <span className={clsx('text-xs sm:text-sm', state === 'todo' ? 'text-muted-fg' : 'font-semibold')}>
                {label}
                <span className="sr-only"> ({t('ui.stepOf', { n: num(i + 1), total: num(steps.length) })}{state !== 'todo' && `, ${t(`ui.${state}`)}`})</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
