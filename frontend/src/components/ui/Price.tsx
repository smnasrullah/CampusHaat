import { clsx } from 'clsx';
import { taka } from '@/i18n';

const SIZE = { sm: 'text-sm', md: 'text-base', lg: 'text-2xl' } as const;

/** Taka in the reader's digits (৳১,৪৫০ / ৳1,450). `tag` = the amber price tag, the marketplace's mark. */
export function Price({ value, size = 'md', tag, className }: { value: string | number; size?: keyof typeof SIZE; tag?: boolean; className?: string }) {
  return <span className={clsx('font-bold tabular-nums', SIZE[size], tag && 'price-tag', className)}>{taka(value)}</span>;
}
