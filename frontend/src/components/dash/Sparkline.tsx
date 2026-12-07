/** A tiny trend line, drawn as plain SVG (no chart library in the shell). Colour follows the text colour: set it on a parent. */
export function Sparkline({ values, label, className = 'h-8 w-24' }: { values: number[]; label: string; className?: string }) {
  const W = 100, H = 32, pad = 2;
  const flat = values.length < 2 || values.every((v) => v === values[0]);
  const lo = Math.min(...values, 0), hi = Math.max(...values, 1);
  const x = (i: number) => pad + (i / Math.max(1, values.length - 1)) * (W - pad * 2);
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className}>
      {flat ? <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="currentColor" strokeOpacity={0.35} strokeWidth={2} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        : <>
          <path d={`${line} L${x(values.length - 1).toFixed(1)} ${H} L${x(0).toFixed(1)} ${H} Z`} fill="currentColor" fillOpacity={0.12} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </>}
    </svg>
  );
}
