/** The one file that imports the chart library (recharts). It is loaded on its own, only when a chart scrolls into view. */
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { num } from '@/i18n';
import { useEffectsEnabled } from '@/lib/effects';
import type { ChartProps } from './chartTypes';

const color = (tone: string) => `hsl(var(--${tone}))`;

function Tip({ active, payload, label, format, xFormat }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; format: (n: number) => string; xFormat: (s: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-[var(--e2)]">
      <p className="mb-1 font-semibold">{xFormat(String(label))}</p>
      {payload.map((p) => <p key={p.name} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: p.color }} aria-hidden />{p.name}: <b className="tabular-nums">{format(p.value)}</b></p>)}
    </div>
  );
}

export default function ChartImpl({ data, xKey, series, kind, stacked, format = String, xFormat = (s) => s, height = 220 }: ChartProps) {
  const animate = useEffectsEnabled();
  // the chart is hidden from screen readers (the table beside it says the same); its keyboard layer would be a focusable thing inside aria-hidden
  const common = { data, margin: { top: 8, right: 8, bottom: 0, left: 0 }, accessibilityLayer: false };
  const axis = { stroke: 'hsl(var(--muted-fg))', fontSize: 11, tickLine: false, axisLine: false } as const;
  const parts = [
    <CartesianGrid key="g" stroke="hsl(var(--border))" strokeDasharray="3 4" vertical={false} />,
    <XAxis key="x" dataKey={xKey} {...axis} tickFormatter={xFormat} minTickGap={24} />,
    <YAxis key="y" {...axis} width={44} tickFormatter={(v: number) => num(v, { notation: 'compact', maximumFractionDigits: 1 })} allowDecimals={false} />,
    <Tooltip key="t" cursor={{ stroke: 'hsl(var(--border))' }} content={<Tip format={format} xFormat={xFormat} />} />,
  ];
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'area' ? (
          <AreaChart {...common}>
            {parts}
            {series.map((s) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={color(s.tone)} fill={color(s.tone)} fillOpacity={0.14} strokeWidth={2} stackId={stacked ? 'a' : undefined} isAnimationActive={animate} dot={false} />)}
          </AreaChart>
        ) : (
          <BarChart {...common}>
            {parts}
            {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={color(s.tone)} radius={[4, 4, 0, 0]} stackId={stacked ? 'a' : undefined} isAnimationActive={animate} maxBarSize={28} />)}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
