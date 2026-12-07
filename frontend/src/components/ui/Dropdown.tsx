/**
 * A menu that opens at the button that was pressed: portal, placed under it (above when there is no room), kept on
 * screen. One choice out of a few: role="menuitemradio", ↑ ↓ Home End Enter, Esc and outside clicks close it.
 */
import {
  autoUpdate, flip, FloatingFocusManager, FloatingPortal, offset, shift, useClick, useDismiss, useFloating, useInteractions, useListNavigation, useRole,
} from '@floating-ui/react';
import { clsx } from 'clsx';
import { Check } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface DropdownOption<V extends string> { value: V; label: string; icon?: ReactNode }

export function Dropdown<V extends string>({ label, title, value, options, onChange, trigger, className }: {
  /** The button's accessible name; also names the menu. */
  label: string;
  title?: string;
  value: V;
  options: DropdownOption<V>[];
  onChange: (value: V) => void;
  /** What the button shows. */
  trigger: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const items = useRef<(HTMLElement | null)[]>([]);
  const selected = Math.max(0, options.findIndex((o) => o.value === value));
  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-end',
    strategy: 'fixed',
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: 'menu' }),
    // the menu opens on the current choice however it was opened (Enter, arrows or a tap)
    useListNavigation(context, { listRef: items, activeIndex: active, selectedIndex: selected, onNavigate: setActive, loop: true, focusItemOnOpen: true }),
  ]);
  // inside a modal <dialog> (the phone menu) Esc must close this menu only, not the dialog under it
  const keepDialog = (e: KeyboardEvent) => { if (open && e.key === 'Escape') e.preventDefault(); };
  const choose = (v: V) => {
    onChange(v);
    setOpen(false);
    (refs.domReference.current as HTMLElement | null)?.focus();
  };
  // a dialog is in the browser's top layer and makes the rest of the page inert: the menu has to be inside it
  const dialog = (refs.domReference.current as Element | null)?.closest('dialog') as HTMLElement | null;

  return (
    <>
      <button ref={refs.setReference} type="button" className={clsx('icon-btn', className)} aria-label={label} title={title} {...getReferenceProps({ onKeyDown: keepDialog })}>
        {trigger}
      </button>
      {open && (
        <FloatingPortal root={dialog ?? undefined}>
          <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
            <div
              ref={refs.setFloating}
              // unseen until placed, but not visibility: hidden, which could not take the focus
              style={{ ...floatingStyles, opacity: isPositioned ? 1 : 0 }}
              className="card anim-pop z-[70] min-w-44 max-w-[calc(100vw-1rem)] p-1 text-fg shadow-soft"
              {...getFloatingProps({ onKeyDown: keepDialog, 'aria-label': label })}
            >
              {options.map((o, i) => (
                <button
                  key={o.value}
                  ref={(el) => { items.current[i] = el; }}
                  type="button"
                  className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium hover:bg-muted focus-visible:bg-muted focus-visible:-outline-offset-2"
                  tabIndex={active === i ? 0 : -1}
                  {...getItemProps({ onClick: () => choose(o.value) })}
                  role="menuitemradio"
                  aria-checked={o.value === value}
                >
                  {o.icon}
                  <span className="flex-1">{o.label}</span>
                  <Check className={clsx('h-4 w-4 text-primary', o.value !== value && 'invisible')} aria-hidden />
                </button>
              ))}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
