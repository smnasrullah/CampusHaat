import { useEffect, useRef } from 'react';
import { usePointerEffects } from '@/lib/effects';

const HOT = 'a,button,[role=button],input,select,textarea,label,summary,[data-cursor=hot]';

/**
 * A soft light, a dot and a ring that follow a mouse. Only `transform` changes (compositor work, no layout), writes
 * happen once per frame, and the frame loop stops as soon as the ring has caught up. Not mounted for touch,
 * reduced motion or the "reduce effects" setting, so it then costs nothing.
 */
function Pointer() {
  const glow = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let tx = innerWidth / 2, ty = innerHeight / 3, x = tx, y = ty, raf = 0, hot = false;
    const at = (el: HTMLElement | null, px: number, py: number) => { if (el) el.style.transform = `translate3d(${px}px, ${py}px, 0)`; };
    const frame = () => {
      x += (tx - x) * 0.2; // ease toward the pointer
      y += (ty - y) * 0.2;
      at(dot.current, tx, ty);
      at(ring.current, x, y);
      at(glow.current, x, y);
      ring.current?.classList.toggle('is-active', hot);
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.3 ? requestAnimationFrame(frame) : 0;
    };
    const wake = () => { raf ||= requestAnimationFrame(frame); };
    const move = (e: PointerEvent) => { tx = e.clientX; ty = e.clientY; wake(); };
    const over = (e: PointerEvent) => { hot = !!(e.target as Element | null)?.closest?.(HOT); wake(); };
    addEventListener('pointermove', move, { passive: true });
    addEventListener('pointerover', over, { passive: true });
    wake();
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerover', over);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div aria-hidden>
      <div ref={glow} className="fx-glow" />
      <div ref={ring} className="cursor-ring" />
      <div ref={dot} className="cursor-dot" />
    </div>
  );
}

export function CursorFX() {
  return usePointerEffects() ? <Pointer /> : null;
}
