/**
 * Arriving from a notification (router state `highlight`): outline the thing it was about for a moment, so the eye
 * finds it. The page marks it with `data-entity-id="<id>"`; without one, the page's heading. Waits up to 4 s for the
 * page to load it. A static outline, no animation, so it also shows with reduced motion.
 */
import { useEffect, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';

const WAIT_MS = 4000;
const SHOW_MS = 2400;
export const HIGHLIGHT_CLASS = 'arrival-highlight';

export function findTarget(root: ParentNode, id: string | true): HTMLElement | null {
  const byId = typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? root.querySelector<HTMLElement>(`[data-entity-id="${id}"]`) : null;
  return byId ?? root.querySelector<HTMLElement>('h1');
}

export function useArrivalHighlight(main: RefObject<HTMLElement | null>): void {
  const loc = useLocation();
  const want = (loc.state as { highlight?: string | true } | null)?.highlight;
  useEffect(() => {
    if (!want || !main.current) return;
    const root = main.current;
    let shown: HTMLElement | null = null;
    let off = 0;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const el = findTarget(root, want);
      if (!el && Date.now() - started < WAIT_MS) return;
      clearInterval(timer);
      if (!el) return;
      shown = el;
      el.classList.add(HIGHLIGHT_CLASS);
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      off = window.setTimeout(() => el.classList.remove(HIGHLIGHT_CLASS), SHOW_MS);
    }, 100);
    return () => { clearInterval(timer); clearTimeout(off); shown?.classList.remove(HIGHLIGHT_CLASS); };
  }, [want, loc.key, main]);
}
