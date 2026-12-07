import { currentLang, dayFmt } from '@/i18n';
import { dayKey } from './util';

const TZ = 'Asia/Dhaka';
const locale = () => (currentLang() === 'bn' ? 'bn-BD' : 'en-GB');

/** 3:42 pm: the time of a message, in Bangladesh time. */
export const timeFmt = (iso: string): string => new Intl.DateTimeFormat(locale(), { timeStyle: 'short', timeZone: TZ }).format(new Date(iso));

/** The time for today, otherwise the date: the stamp of a conversation in the list. */
export const listTime = (iso: string): string => (dayKey(iso) === dayKey(new Date().toISOString()) ? timeFmt(iso) : dayFmt(iso));

/** today / yesterday / a date: the day separators. */
export function dayLabel(iso: string, t: (key: string) => string): string {
  const now = Date.now();
  if (dayKey(iso) === dayKey(new Date(now).toISOString())) return t('chat.today');
  if (dayKey(iso) === dayKey(new Date(now - 86_400_000).toISOString())) return t('chat.yesterday');
  return dayFmt(iso);
}
