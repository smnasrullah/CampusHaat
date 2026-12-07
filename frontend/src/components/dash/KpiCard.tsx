import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Skeleton } from '@/components/ui';
import { useCountUp } from '@/lib/countUp';
import { num } from '@/i18n';
import { Sparkline } from './Sparkline';

export type KpiTone = 'default' | 'warn' | 'danger' | 'success';
const TONE: Record<KpiTone, string> = { default: 'text-primary', warn: 'text-warn', danger: 'text-danger', success: 'text-success' };

interface Props {
  label: string;
  /** A count, or already formatted text (money, "3 h"). Numbers count up. */
  value?: number | string;
  format?: (n: number) => string;
  icon?: LucideIcon;
  hint?: ReactNode;
  to?: string;
  tone?: KpiTone;
  /** A trend: shown as a sparkline with `trendLabel` as its text. */
  series?: number[];
  trendLabel?: string;
  loading?: boolean;
  className?: string;
}

function Figure({ value, format }: { value: number; format?: (n: number) => string }) {
  const shown = useCountUp(value);
  const f = format ?? num;
  // screen readers get the final number once, not every frame of the climb
  return <><span aria-hidden>{f(Math.round(shown))}</span><span className="sr-only">{f(value)}</span></>;
}

/** One number that matters: label, big figure (counts up), an optional trend and a link to where it is handled. */
export function KpiCard({ label, value, format, icon: Icon, hint, to, tone = 'default', series, trendLabel, loading, className }: Props) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium text-muted-fg">{label}</span>
        {Icon && <Icon className={clsx('h-5 w-5 shrink-0', TONE[tone])} aria-hidden />}
      </span>
      {loading || value === undefined ? <Skeleton className="mt-2 h-9 w-24" /> : (
        <span className="mt-1 block text-3xl font-bold tabular-nums leading-tight">
          {typeof value === 'number' ? <Figure value={value} format={format} /> : value}
        </span>
      )}
      <span className="mt-1 flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
        <span className="min-w-24 flex-1 text-xs text-muted-fg">{hint}</span>
        {series && trendLabel && <span className={TONE[tone]}><Sparkline values={series} label={trendLabel} /></span>}
      </span>
    </>
  );
  const cls = clsx('card block p-4', to && 'card-hover', className);
  return to ? <Link to={to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}
