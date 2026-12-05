import { clsx } from 'clsx';

const SIZE = { 24: 'h-6 w-6 text-[11px]', 32: 'h-8 w-8 text-sm', 40: 'h-10 w-10 text-base', 56: 'h-14 w-14 text-xl' } as const;

/** A person: their photo, or the first letter of their name on the soft brand colour. Decorative: name them in text. */
export function Avatar({ name, src, size = 32, className }: { name: string; src?: string | null; size?: keyof typeof SIZE; className?: string }) {
  const cls = clsx('inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-primary-soft font-semibold text-primary', SIZE[size], className);
  return src
    ? <img src={src} alt="" className={clsx(cls, 'object-cover')} loading="lazy" decoding="async" />
    : <span className={cls} aria-hidden>{[...name.trim()][0]?.toUpperCase() ?? '?'}</span>;
}
