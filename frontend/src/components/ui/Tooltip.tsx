import {
  autoUpdate, flip, FloatingPortal, offset, shift, useDismiss, useFloating, useFocus, useHover, useInteractions, useRole,
} from '@floating-ui/react';
import { cloneElement, useState, type ReactElement } from 'react';

/** Extra words for a control that already has a name (it describes, it never names). Hover after 300 ms, or focus;
 *  Esc closes it. */
export function Tooltip({ content, children }: { content: string; children: ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open, onOpenChange: setOpen, placement: 'top', strategy: 'fixed',
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })], whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, { delay: { open: 300, close: 0 }, move: false }), useFocus(context), useDismiss(context), useRole(context, { role: 'tooltip' }),
  ]);
  const dialog = (refs.domReference.current as Element | null)?.closest('dialog') as HTMLElement | null;
  return (
    <>
      {cloneElement(children, getReferenceProps({ ref: refs.setReference, ...children.props }))}
      {open && (
        <FloatingPortal root={dialog ?? undefined}>
          <div ref={refs.setFloating} style={floatingStyles} {...getFloatingProps()}
            className="anim-fade z-[80] max-w-64 rounded-ui-sm bg-fg px-2.5 py-1.5 text-xs font-medium text-bg shadow-e2">
            {content}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
