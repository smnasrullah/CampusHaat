import { Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';
import { asciiDigits } from '@/lib/validate';

/** − [n] +, kept between min and max. The box takes Bangla or Latin digits and settles when it loses focus. */
export function QuantityStepper({ value, min = 1, max, onChange, label }: { value: number; min?: number; max: number; onChange: (n: number) => void; label: string }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(num(value, { useGrouping: false }));
  useEffect(() => setDraft(num(value, { useGrouping: false })), [value]);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const settle = () => {
    const n = parseInt(asciiDigits(draft), 10);
    const next = Number.isFinite(n) ? clamp(n) : value;
    setDraft(num(next, { useGrouping: false }));
    if (next !== value) onChange(next);
  };
  const btn = 'grid h-11 w-11 place-items-center rounded-ui-sm transition-colors duration-instant hover:bg-muted disabled:opacity-40';
  return (
    <div className="inline-flex items-center rounded-ui-md border border-field-border/60 bg-card">
      <button type="button" className={btn} onClick={() => onChange(clamp(value - 1))} disabled={value <= min} aria-label={t('ui.decrease')}><Minus className="h-4 w-4" aria-hidden /></button>
      <input
        role="spinbutton" aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} inputMode="numeric"
        className="h-11 w-12 bg-transparent text-center font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={settle} onKeyDown={(e) => { if (e.key === 'Enter') settle(); }}
      />
      <button type="button" className={btn} onClick={() => onChange(clamp(value + 1))} disabled={value >= max} aria-label={t('ui.increase')}><Plus className="h-4 w-4" aria-hidden /></button>
    </div>
  );
}
