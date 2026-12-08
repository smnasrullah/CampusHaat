import {
  autoUpdate, flip, FloatingFocusManager, FloatingNode, FloatingPortal, FloatingTree, offset, shift, useClick, useDismiss, useFloating, useFloatingNodeId,
  useFloatingParentNodeId, useInteractions, useRole, type Placement,
} from '@floating-ui/react';
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react';

type PopoverProps = {
  trigger: ReactElement<Record<string, unknown>>; children: ReactNode | ((close: () => void) => ReactNode); label: string; placement?: Placement; className?: string;
};

/** A panel that opens at its button (account menu, filters): click or Enter opens it, Esc and outside clicks close it,
 *  focus goes back to the button. `children` may be a function to close it from inside (after following a link).
 *  Popovers nest (a message's info inside the quick messenger): a click in the inner one is not "outside" the outer. */
export function Popover(props: PopoverProps) {
  return useFloatingParentNodeId() === null ? <FloatingTree><PopoverNode {...props} /></FloatingTree> : <PopoverNode {...props} />;
}

function PopoverNode({ trigger, children, label, placement = 'bottom-end', className }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const nodeId = useFloatingNodeId();
  const { refs, floatingStyles, context, isPositioned } = useFloating({
    nodeId, open, onOpenChange: setOpen, placement, strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })], whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([useClick(context), useDismiss(context), useRole(context, { role: 'dialog' })]);
  const close = () => setOpen(false);
  const dialog = (refs.domReference.current as Element | null)?.closest('dialog') as HTMLElement | null;
  return (
    <>
      {cloneElement(trigger, getReferenceProps({ ref: refs.setReference, ...trigger.props }))}
      <FloatingNode id={nodeId}>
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
      </FloatingNode>
    </>
  );
}
