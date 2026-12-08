/**
 * Arriving from a notification (router state `highlight`): outline the thing it was about for a moment, so the eye
 * finds it. The page marks a part with `data-section="<hash>"` (the address names it) or a row with
 * `data-entity-id="<id>"`; without either, the page's heading, but only after the page has had time to load them.
 * A static outline, no animation, so it also shows with reduced motion.
 */
import { useEffect, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';

const WAIT_MS = 4000;
const HEADING_AFTER_MS = 1500;
const SHOW_MS = 2400;
export const HIGHLIGHT_CLASS = 'arrival-highlight';

const isId = (id: string | true): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);

function exact(root: ParentNode, id: string | true, hash: string): HTMLElement | null {
  const part = /^#([a-z-]+)$/.exec(hash)?.[1]; // never a selector from outside
  const section = part ? root.querySelector<HTMLElement>(`[data-section="${part}"]`) : null;
  return section ?? (isId(id) ? root.querySelector<HTMLElement>(`[data-entity-id="${id}"]`) : null);
}

export function findTarget(root: ParentNode, id: string | true, hash = ''): HTMLElement | null {
  return exact(root, id, hash) ?? root.querySelector<HTMLElement>('h1');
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
      const waited = Date.now() - started;
      const el = exact(root, want, loc.hash) ?? (!isId(want) || waited >= HEADING_AFTER_MS ? root.querySelector<HTMLElement>('h1') : null);
      if (!el && waited < WAIT_MS) return;
      clearInterval(timer);
      if (!el) return;
      shown = el;
      el.classList.add(HIGHLIGHT_CLASS);
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      off = window.setTimeout(() => el.classList.remove(HIGHLIGHT_CLASS), SHOW_MS);
    }, 100);
    return () => { clearInterval(timer); clearTimeout(off); shown?.classList.remove(HIGHLIGHT_CLASS); };
  }, [want, loc.key, loc.hash, main]);
}
