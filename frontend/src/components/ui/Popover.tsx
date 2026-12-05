import {
  autoUpdate, flip, FloatingFocusManager, FloatingPortal, offset, shift, useClick, useDismiss, useFloating, useInteractions, useRole, type Placement,
} from '@floating-ui/react';
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react';

/** A panel that opens at its button (account menu, filters): click or Enter opens it, Esc and outside clicks close it,
 *  focus goes back to the button. `children` may be a function to close it from inside (after following a link). */
export function Popover({ trigger, children, label, placement = 'bottom-end', className }: {
  trigger: ReactElement<Record<string, unknown>>; children: ReactNode | ((close: () => void) => ReactNode); label: string; placement?: Placement; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open, onOpenChange: setOpen, placement, strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })], whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([useClick(context), useDismiss(context), useRole(context, { role: 'dialog' })]);
  const close = () => setOpen(false);
  const dialog = (refs.domReference.current as Element | null)?.closest('dialog') as HTMLElement | null;
  return (
    <>
      {cloneElement(trigger, getReferenceProps({ ref: refs.setReference, ...trigger.props }))}
      {open && (
        <FloatingPortal root={dialog ?? undefined}>
          <FloatingFocusManager context={context} modal={false} returnFocus>
            <div ref={refs.setFloating} aria-label={label} {...getFloatingProps()}
              style={{ ...floatingStyles, opacity: isPositioned ? 1 : 0 }}
              className={className ?? 'anim-pop z-[70] min-w-56 max-w-[calc(100vw-1rem)] rounded-ui-md border border-border bg-card p-1.5 text-fg shadow-e3'}>
              {typeof children === 'function' ? children(close) : children}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
