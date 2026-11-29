import { clsx } from 'clsx';

export type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type Size = 'sm' | 'md' | 'lg';

// Every class name is written out in full: Tailwind removes component styles it cannot find as text in the source,
// so a built name like `btn-${size}` silently ships a button with no size or colour.
export const VARIANT: Record<Variant, string> = { primary: 'btn-primary', secondary: 'btn-secondary', ghost: 'btn-ghost', danger: 'btn-danger' };
export const SIZE: Record<Size, string> = { sm: 'btn-sm', md: 'btn-md', lg: 'btn-lg' };

export const buttonClass = (variant: Variant = 'primary', size: Size = 'md', className?: string) => clsx('btn', VARIANT[variant], SIZE[size], className);
