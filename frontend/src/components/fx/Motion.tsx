import { clsx } from 'clsx';
import { useRef, type PointerEvent, type ReactNode } from 'react';
import { usePointerEffects } from '@/lib/effects';

/** Page transition: a short CSS fade (collapsed by the reduced-motion rules in index.css). */
export function PageTransition({ children }: { children: ReactNode }) {
  return <div className="page-enter">{children}</div>;
}

/**
 * Card that tilts toward a mouse and shows a light under it. The card's box is measured once on enter (never during
 * movement) and styles are written once per frame.
 */
export function TiltCard({ children, className, max = 5 }: { children: ReactNode; className?: string; max?: number }) {
  const on = usePointerEffects();
  const box = useRef<DOMRect | null>(null);
  const raf = useRef(0);

  const enter = (e: PointerEvent<HTMLDivElement>) => {
    box.current = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.willChange = 'transform';
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, r = box.current, cx = e.clientX, cy = e.clientY;
    if (!r || raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const x = (cx - r.left) / r.width, y = (cy - r.top) / r.height;
      el.style.transform = `perspective(900px) rotateX(${(0.5 - y) * max}deg) rotateY(${(x - 0.5) * max}deg)`;
      el.style.setProperty('--px', `${x * 100}%`);
      el.style.setProperty('--py', `${y * 100}%`);
    });
  };
  const leave = (e: PointerEvent<HTMLDivElement>) => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    e.currentTarget.style.transform = '';
    e.currentTarget.style.willChange = '';
  };
  return (
    <div
      onPointerEnter={on ? enter : undefined}
      onPointerMove={on ? move : undefined}
      onPointerLeave={on ? leave : undefined}
      className={clsx('card card-hover transition-transform duration-150', on && 'spotlight', className)}
    >
      {children}
    </div>
  );
}
