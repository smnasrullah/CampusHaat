import { clsx } from 'clsx';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { cloneElement, createContext, forwardRef, isValidElement, useContext, useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactElement, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, type LinkProps } from 'react-router-dom';
import { errorMessage, technicalDetail } from '@/lib/api';
import { buttonClass, type Size, type Variant } from './buttonClass';
import { trapTab } from './focusTrap';
import { lockScroll } from './scrollLock';

// ---------------------------------------------------------------- Button

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant, size, loading, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

/** A link that looks like a button: one tab stop, never a <button> inside an <a>. */
export function LinkButton({ variant, size, className, ...rest }: LinkProps & { variant?: Variant; size?: Size }) {
  return <Link {...rest} className={buttonClass(variant, size, className)} />;
}

// ---------------------------------------------------------------- Fields
/**
 * A labelled control. The single child receives the id the label points at, plus aria-describedby / aria-invalid.
 * With `group`, the child is a set of controls (chips, a radio list) and is named as a group instead.
 */
export function Field({ label, error, hint, group, children }: { label?: string; error?: string; hint?: string; group?: boolean; children: ReactNode }) {
  const auto = useId();
  const child = isValidElement(children) ? (children as ReactElement<{ id?: string }>) : null;
  const id = child?.props.id ?? auto;
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div role={group ? 'group' : undefined} aria-labelledby={group ? `${id}-label` : undefined} aria-describedby={group ? note : undefined}>
      {label && (group ? <p id={`${id}-label`} className="label">{label}</p> : <label htmlFor={id} className="label">{label}</label>)}
      {!group && child ? cloneElement(child, { id, 'aria-describedby': note, 'aria-invalid': error ? true : undefined } as object) : children}
      {hint && !error && <p id={note} className="mt-1 text-xs text-muted-fg">{hint}</p>}
      {error && <p id={note} className="mt-1 text-xs text-danger" role="alert">{error}</p>}
    </div>
  );
}
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={clsx('input', className)} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} rows={4} {...p} className={clsx('input resize-y', className)} />;
});
const CHEVRON = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")";
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...p }, ref) {
  return (
    <select ref={ref} {...p} className={clsx('input appearance-none bg-no-repeat pr-9', className)} style={{ backgroundImage: CHEVRON, backgroundPosition: 'right 12px center' }}>
      {children}
    </select>
  );
});

// ------------------------------------------------------------ small bits
export type Tone = 'muted' | 'primary' | 'success' | 'warn' | 'danger';
export function Badge({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  const t = { muted: 'bg-muted text-muted-fg', primary: 'bg-primary/12 text-primary', success: 'bg-success/12 text-success', warn: 'bg-warn/12 text-warn', danger: 'bg-danger/12 text-danger' }[tone];
  return <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', t)}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  completed: 'success', delivered: 'success', courier_assigned: 'primary', out_for_delivery: 'primary', picked_up_by_courier: 'primary', ready_for_pickup: 'success',
  placed: 'warn', awaiting_courier_selection: 'warn', awaiting_fee_payment: 'warn', fee_verifying: 'warn', seller_accepted: 'primary',
  cancelled: 'danger', seller_rejected: 'danger', disputed: 'danger', refunded: 'muted',
};
export function OrderStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONE[status] ?? 'muted'}>{t(`order.status.${status}`, { defaultValue: status })}</Badge>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('skeleton', className)} aria-hidden />;
}

/** Several skeletons with one announcement for screen readers. */
export function Loading({ rows = 3, className = 'h-16', grid }: { rows?: number; className?: string; grid?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" className={grid ?? 'space-y-3'}>
      <span className="sr-only">{t('common.loading')}</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={className} />)}
    </div>
  );
}

export function EmptyState({ title, hint, action, icon, art }: { title: string; hint?: string; action?: ReactNode; icon?: ReactNode; /** An illustration from components/art; replaces the icon tile. */ art?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 border-dashed px-6 py-12 text-center">
      {art && <div aria-hidden>{art}</div>}
      {!art && icon && <div className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/12 text-primary" aria-hidden>{icon}</div>}
      <p className="text-lg font-semibold">{title}</p>
      {hint && <p className="max-w-md text-sm text-muted-fg">{hint}</p>}
      {action}
    </div>
  );
}

/** What went wrong in plain words, and a way to try again. The technical detail goes to the console only. */
export function ErrorState({ error, onRetry, retrying, compact }: { error: unknown; onRetry?: () => void; retrying?: boolean; compact?: boolean }) {
  const { t } = useTranslation();
  useEffect(() => { if (error) console.warn(`request failed: ${technicalDetail(error)}`); }, [error]);
  return (
    <div role="alert" className={clsx('flex flex-col items-center gap-3 text-center', compact ? 'px-3 py-4 text-sm' : 'card border-danger/50 px-6 py-10')}>
      <AlertTriangle className={clsx('text-danger', compact ? 'h-6 w-6' : 'h-8 w-8')} aria-hidden />
      <p className="font-semibold">{errorMessage(error, t)}</p>
      {onRetry && <Button type="button" variant="secondary" loading={retrying} onClick={onRetry}>{t('common.retry')}</Button>}
    </div>
  );
}

interface QueryLike<T> { data: T | undefined; isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown }
/**
 * The three states every list needs: skeleton while loading, error with retry, empty with the next step.
 * Data already on screen stays there if a refresh fails.
 */
export function QueryState<T>({ query, isEmpty, empty, loading, compact, children }: { query: QueryLike<T>; isEmpty?: (d: T) => boolean; empty?: ReactNode; loading?: ReactNode; compact?: boolean; children: (data: T) => ReactNode }) {
  const retry = () => void query.refetch();
  const failed = <ErrorState error={query.error} onRetry={retry} retrying={query.isFetching} compact={compact} />;
  if (query.data === undefined) return query.isError ? failed : <>{loading ?? <Loading />}</>;
  const data = query.data;
  const nothing = isEmpty ? isEmpty(data) : Array.isArray(data) && data.length === 0;
  return (
    <>
      {query.isError && <div className="mb-3">{failed}</div>}
      {nothing && empty ? empty : children(data)}
    </>
  );
}

export function Alert({ tone = 'warn', children, action }: { tone?: 'warn' | 'danger' | 'success' | 'primary'; children: ReactNode; action?: ReactNode }) {
  const t = { warn: 'border-warn/50 bg-warn/10', danger: 'border-danger/50 bg-danger/10', success: 'border-success/50 bg-success/10', primary: 'border-primary/50 bg-primary/10' }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={clsx('flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border px-4 py-3 text-sm', t)}>
      <div className="min-w-0">{children}</div>
      {action}
    </div>
  );
}

/**
 * A native modal <dialog>: the rest of the page is inert, Esc closes it, Tab stays inside, and focus returns to
 * where it was. `variant="sheet"` slides in from the side (phone menus).
 */
export function Modal({ open, onClose, title, children, variant = 'modal', wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; variant?: 'modal' | 'sheet'; wide?: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    const release = lockScroll();
    return () => {
      if (el.open) el.close();
      release();
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={clsx(variant === 'sheet' ? 'sheet' : 'modal', wide && 'modal-wide')}
      // stopPropagation: React passes cancel up to a dialog this one was opened from, which would close it too
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
      onKeyDown={trapTab}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} // the backdrop
    >
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={heading} className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="icon-btn -mr-2"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** A page shown inside another page (a Settings tab): its header is a section heading under the page's h1. */
export const NestedPage = createContext(false);

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  const nested = useContext(NestedPage);
  const Heading = nested ? 'h2' : 'h1';
  return (
    <div className={clsx('flex flex-wrap items-end justify-between gap-3', nested ? 'mb-4' : 'mb-6')}>
      <div className="min-w-0">
        <Heading className={clsx('break-words font-bold tracking-tight', nested ? 'text-xl' : 'text-2xl sm:text-3xl')}>{title}</Heading>
        {sub && <p className="mt-1 max-w-2xl text-sm text-muted-fg">{sub}</p>}
      </div>
      {actions}
    </div>
  );
}

// ---------------------------------------------------------------- Phase 17 primitives (one file each)
export { Avatar } from './Avatar';
export { Breadcrumb } from './Breadcrumb';
export { Chip } from './Chip';
export { IconButton } from './IconButton';
export { Pagination } from './Pagination';
export { Price } from './Price';
export { QuantityStepper } from './QuantityStepper';
export { Rating } from './Rating';
export { Stepper } from './Stepper';
export { Accordion } from './Accordion';
export { Popover } from './Popover';
export { Sheet } from './Sheet';
export { Tabs, type TabItem } from './Tabs';
export { Tooltip } from './Tooltip';
