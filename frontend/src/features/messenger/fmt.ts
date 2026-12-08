import { currentLang, dayFmt } from '@/i18n';
import { dayKey } from './util';

const TZ = 'Asia/Dhaka';
const locale = () => (currentLang() === 'bn' ? 'bn-BD' : 'en-GB');

/** 15:42: the time of a message, 24-hour Bangladesh time (bn-BD's 12-hour style puts a Latin "AM" after Bangla digits). */
export const timeFmt = (iso: string): string => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ }).format(new Date(iso));

/** The time for today, otherwise the date: the stamp of a conversation in the list. */
export const listTime = (iso: string): string => (dayKey(iso) === dayKey(new Date().toISOString()) ? timeFmt(iso) : dayFmt(iso));

/** today / yesterday / a date: the day separators. */
export function dayLabel(iso: string, t: (key: string) => string): string {
  const now = Date.now();
  if (dayKey(iso) === dayKey(new Date(now).toISOString())) return t('chat.today');
  if (dayKey(iso) === dayKey(new Date(now - 86_400_000).toISOString())) return t('chat.yesterday');
  return dayFmt(iso);
}
