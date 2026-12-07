import { useTranslation } from 'react-i18next';
import { OrderStatusBadge } from '@/components/ui';
import { num } from '@/i18n';
import { stepKey, type Flow } from './flows';
import { Backdrop, Scene } from './Scenes';

/** The same story as readable cards, with no motion: for reduced motion and the "Reduce effects" switch. */
export function StaticSteps({ flow, mode }: { flow: Flow; mode: 'page' | 'compact' }) {
  const Title = mode === 'page' ? 'h2' : 'h3';
  const { t } = useTranslation();
  return (
    <ol className="space-y-3">
      {flow.steps.map((s, i) => (
        <li key={s.id} className="card grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center">
          <div className="flex gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-base font-bold text-primary-fg" aria-hidden>{num(i + 1)}</span>
            <div className="min-w-0">
              <Title className="font-semibold">{t(`${stepKey(flow, s)}.t`)}</Title>
              <p className="mt-1 text-sm text-muted-fg">{t(`${stepKey(flow, s)}.d`)}</p>
              {!!s.statuses?.length && <p className="mt-2 flex flex-wrap items-center gap-1.5">{s.statuses.map((x) => <OrderStatusBadge key={x} status={x} />)}</p>}
            </div>
          </div>
          <svg viewBox="0 0 480 320" className="hidden aspect-[3/2] w-full rounded-ui-md bg-surface-2 sm:block" aria-hidden focusable="false"><Backdrop still /><Scene name={s.scene} still /></svg>
        </li>
      ))}
    </ol>
  );
}
