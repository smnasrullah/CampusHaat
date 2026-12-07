import { Bike, Store, UserRound } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useEffectsEnabled } from '@/lib/effects';
import { flowsOf, getFlow, ROLES, type RoleKey } from './flows';
import { StaticSteps } from './StaticSteps';
import { Storyboard } from './Storyboard';

const ICON = { user: UserRound, delivery: Bike, shop: Store } as const;
const isRole = (v: string | null): v is RoleKey => !!v && (ROLES as string[]).includes(v);

/**
 * Who are you? (User, Delivery man, Shop) and, for a user, which story (buy, sell, jobs). The choice lives in the address
 * (`?role=delivery&flow=sell`) on the page, so a link shows the same story; on the home page it is local.
 * With reduced motion or "Reduce effects" the animation is replaced by plain step cards.
 */
export default function HowItWorks({ mode }: { mode: 'page' | 'compact' }) {
  const { t } = useTranslation();
  const id = useId();
  const effects = useEffectsEnabled();
  const [sp, setSp] = useSearchParams();
  const [local, setLocal] = useState<{ role: RoleKey; flow: string | null }>({ role: 'user', flow: null });
  const page = mode === 'page';
  const role = page ? (isRole(sp.get('role')) ? (sp.get('role') as RoleKey) : 'user') : local.role;
  const flow = getFlow(role, page ? sp.get('flow') : local.flow);
  const flows = flowsOf(role);

  const choose = (r: RoleKey, f?: string) => {
    if (page) {
      const next = new URLSearchParams(sp);
      next.set('role', r);
      if (f) next.set('flow', f); else next.delete('flow');
      setSp(next, { replace: true, preventScrollReset: true });
      const top = document.getElementById(`${id}-story`)?.getBoundingClientRect().top ?? 0;
      if (top < 0) document.getElementById(`${id}-story`)?.scrollIntoView({ block: 'start' }); // back to the first step of the new story
    } else setLocal({ role: r, flow: f ?? null });
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ROLES.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const r = ROLES[(to + ROLES.length) % ROLES.length];
    choose(r);
    document.getElementById(`${id}-tab-${r}`)?.focus();
  };

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t('how.who')} className="inline-flex max-w-full flex-wrap gap-1 rounded-ui-lg bg-surface-2 p-1">
        {ROLES.map((r, i) => {
          const Icon = ICON[r];
          return (
            <button key={r} id={`${id}-tab-${r}`} type="button" role="tab" aria-selected={r === role} aria-controls={`${id}-story`} tabIndex={r === role ? 0 : -1}
              onClick={() => choose(r)} onKeyDown={(e) => onTabKey(e, i)}
              className="inline-flex min-h-11 items-center gap-2 rounded-ui-md px-4 text-sm font-semibold transition-colors duration-quick hover:bg-card aria-selected:bg-card aria-selected:text-primary aria-selected:shadow-e1">
              <Icon className="h-4 w-4" aria-hidden />{t(`how.roles.${r}`)}
            </button>
          );
        })}
      </div>
      {flows.length > 1 && (
        <div role="group" aria-label={t('how.which')} className="flex flex-wrap gap-2">
          {flows.map((f) => <button key={f} type="button" className="chip min-h-11 bg-card font-medium" aria-pressed={f === flow.flow} onClick={() => choose(role, f)}>{t(`how.flows.${f}`)}</button>)}
        </div>
      )}
      <div id={`${id}-story`} role="tabpanel" aria-label={t(`how.roles.${role}`)}>
        {effects ? <Storyboard key={`${flow.role}-${flow.flow}`} flow={flow} mode={mode} /> : <StaticSteps flow={flow} mode={mode} />}
      </div>
    </div>
  );
}
