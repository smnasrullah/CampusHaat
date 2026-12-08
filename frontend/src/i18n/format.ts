/** Numbers, taka and dates in the UI language. Pure (language passed in) so they can be tested. */
export type Lang = 'bn' | 'en';

const numberLocale = (l: Lang) => (l === 'bn' ? 'bn-BD' : 'en-BD');
const dateLocale = (l: Lang) => (l === 'bn' ? 'bn-BD' : 'en-GB');
// the business runs on Bangladesh time whatever the device says
const TZ = 'Asia/Dhaka';

export function formatNumber(n: number | string, lang: Lang, options?: Intl.NumberFormatOptions): string {
  const v = Number(n);
  return Number.isFinite(v) ? new Intl.NumberFormat(numberLocale(lang), options).format(v) : '—';
}

/** ৳1,450 — whole taka without decimals, otherwise both paisa digits; the minus sign goes before the symbol. */
export function formatTaka(n: number | string, lang: Lang): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  const digits = Number.isInteger(v) ? 0 : 2;
  return `${v < 0 ? '−' : ''}৳${formatNumber(Math.abs(v), lang, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

const valid = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : d; };

export function formatDateTime(iso: string, lang: Lang): string {
  const d = valid(iso);
  return d ? new Intl.DateTimeFormat(dateLocale(lang), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: TZ }).format(d) : '—';
}

export function formatDate(iso: string, lang: Lang): string {
  const d = valid(iso);
  return d ? new Intl.DateTimeFormat(dateLocale(lang), { dateStyle: 'medium', timeZone: TZ }).format(d) : '—';
}
