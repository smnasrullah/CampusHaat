import type { LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { EmptyState } from '@/components/ui';

/** A titled panel for a chart. `empty` shows a designed empty state instead of an axis with nothing on it. */
export function ChartCard({ title, sub, actions, empty, emptyIcon: Icon, emptyTitle, emptyHint, children, className }: {
  title: string; sub?: string; actions?: ReactNode; empty?: boolean; emptyIcon?: LucideIcon; emptyTitle?: string; emptyHint?: string; children: ReactNode; className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`card p-4 ${className ?? ''}`}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><h2 id={id} className="text-base font-semibold">{title}</h2>{sub && <p className="text-xs text-muted-fg">{sub}</p>}</div>
        {actions}
      </header>
      {empty ? <EmptyState icon={Icon && <Icon className="h-7 w-7" />} title={emptyTitle ?? ''} hint={emptyHint} /> : children}
    </section>
  );
}
