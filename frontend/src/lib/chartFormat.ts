import { currentLang } from '@/i18n';

const locale = () => (currentLang() === 'bn' ? 'bn-BD' : 'en-GB');
/** "2026-12" → "Dec" / "ডিসেম্বর" (a month on a chart's axis) */
export const monthLabel = (ym: string) => new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
/** "2026-12-06" → "6 Dec" / "৬ ডিসেম্বর" */
export const dayLabel = (iso: string) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
