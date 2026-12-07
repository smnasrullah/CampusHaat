import { clsx } from 'clsx';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEffectsEnabled } from '@/lib/effects';
import { trapTab } from './focusTrap';
import { lockScroll } from './scrollLock';

const SIDE = { right: 'sheet-right', bottom: 'sheet-bottom', full: 'sheet-full' } as const;
const DRAG_CLOSE_PX = 120;
const DRAG_CLOSE_SPEED = 0.5; // px per ms
const LEAVE_MS = 240; // index.css: .is-leaving

/**
 * A panel that slides in (mini-cart, filters, the phone category list): a native modal <dialog>, so the page behind
 * is inert, Esc closes it, Tab stays inside and focus returns to the opener. It slides out before it unmounts
 * (instantly under reduced motion). A bottom sheet can be dragged down to close when motion is allowed; otherwise the
 * close button is the way out.
 */
export function Sheet({ open, onClose, side, title, children, footer }: { open: boolean; onClose: () => void; side: keyof typeof SIDE; title: string; children: ReactNode; footer?: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const motion = useEffectsEnabled();
  const [mounted, setMounted] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [drag, setDrag] = useState<{ start: number; at: number; t0: number } | null>(null);
  const closingByUs = useRef(false);
  /** The one way out: unmount (the effect cleanup releases the scroll lock and returns focus). */
  const finish = () => { setLeaving(false); setMounted(false); };

  useEffect(() => {
    if (open) { setMounted(true); setLeaving(false); return; }
    if (!mounted) return;
    const el = ref.current;
    const animated = !!el && el.open && motion && getComputedStyle(el).animationName !== 'none' && getComputedStyle(el).animationName !== '';
    if (!animated) { finish(); return; }
    setLeaving(true);
    const fallback = setTimeout(finish, LEAVE_MS + 100); // if animationend never comes (the dialog was hidden mid-way)
    return () => clearTimeout(fallback);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = ref.current;
    if (!mounted || !el) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    closingByUs.current = false;
    const release = lockScroll();
    return () => {
      closingByUs.current = true;
      if (el.open) el.close();
      release();
      if (opener?.isConnected) opener.focus();
    };
  }, [mounted]);

  if (!mounted) return null;

  const dragStart = (e: PointerEvent) => { if (motion && side === 'bottom') { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ start: e.clientY, at: e.clientY, t0: performance.now() }); } };
  const dragMove = (e: PointerEvent) => { if (drag) setDrag({ ...drag, at: Math.max(drag.start, e.clientY) }); };
  const dragEnd = () => {
    if (!drag) return;
    const moved = drag.at - drag.start;
    const speed = moved / Math.max(1, performance.now() - drag.t0);
    setDrag(null);
    if (moved > DRAG_CLOSE_PX || speed > DRAG_CLOSE_SPEED) onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={clsx('sheet-panel', SIDE[side], leaving && 'is-leaving')}
      style={drag ? { transform: `translateY(${drag.at - drag.start}px)`, transition: 'none' } : undefined}
      // stopPropagation: React passes cancel up to a dialog this one was opened from, which would close it too
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
      // the browser may close it without asking (a second Esc, the Android back gesture): tell the owner and unmount
      onClose={(e) => { if (e.target !== e.currentTarget || closingByUs.current) return; if (open) onClose(); finish(); }}
      onKeyDown={trapTab}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) finish(); }}
    >
      <div className="flex h-full max-h-[inherit] flex-col">
        {side === 'bottom' && motion && (
          <div className="flex cursor-grab touch-none justify-center pb-1 pt-2" onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd} aria-hidden>
            <span className="h-1.5 w-10 rounded-full bg-border" />
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2 sm:px-5">
          <h2 id={heading} className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="icon-btn -mr-2"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">{children}</div>
        {footer && <div className="border-t border-border bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">{footer}</div>}
      </div>
    </dialog>
  );
}
