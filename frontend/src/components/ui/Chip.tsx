import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** A pill. `selected` makes it a toggle (aria-pressed); `onRemove` makes it an applied filter you can take away. */
export function Chip({ selected, onClick, onRemove, children }: { selected?: boolean; onClick?: () => void; onRemove?: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  if (onRemove) {
    return (
      <span className="chip gap-1 pr-1">
        {children}
        <button type="button" onClick={onRemove} className="grid h-7 w-7 place-items-center rounded-full hover:bg-muted" aria-label={t('ui.remove', { name: typeof children === 'string' ? children : '' })}>
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      </span>
    );
  }
  return <button type="button" className="chip" aria-pressed={selected === undefined ? undefined : selected} onClick={onClick}>{children}</button>;
}
