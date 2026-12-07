import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui';
import { num } from '@/i18n';
import { markTourSeen } from '@/lib/tour';

const IDS = ['search', 'categories', 'cart', 'theme', 'messages'] as const;
type Id = (typeof IDS)[number];
const GAP = 14;
const PAD = 6;

/** The anchors that are on screen now (the header is built per screen size: a phone has no theme button, say). */
function anchors(): { id: Id; el: HTMLElement }[] {
  return IDS.flatMap((id) => {
    const found = [...document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    });
    const el = found[found.length - 1]; // the phone's tab bar comes after the header in the page
    return el ? [{ id, el }] : [];
  });
}

/**
 * A spotlight on the real buttons, one at a time: Next / Back, Esc or Skip to leave. It reads the page's own
 * `data-tour` anchors, so it can never point at something that is not there; steps whose anchor is hidden at this
 * screen size are left out. Focus moves into the card and returns to where it was.
 */
export default function Tour({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [steps, setSteps] = useState(anchors);
  const [i, setI] = useState(0);
  const [box, setBox] = useState<DOMRect | null>(null);
  const [card, setCard] = useState({ w: 352, h: 190 });
  const cardRef = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const before = useRef<Element | null>(document.activeElement);
  const step = steps[Math.min(i, steps.length - 1)];

  const close = useCallback(() => { markTourSeen(); onClose(); (before.current as HTMLElement | null)?.focus?.(); }, [onClose]);

  const measure = useCallback(() => { if (step) setBox(step.el.getBoundingClientRect()); }, [step]);
  useLayoutEffect(() => {
    if (!step) return;
    step.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measure();
    if (cardRef.current) setCard({ w: cardRef.current.offsetWidth, h: cardRef.current.offsetHeight });
    next.current?.focus({ preventScroll: true });
  }, [step, measure]);

  useEffect(() => {
    let raf = 0;
    const again = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { setSteps(anchors()); measure(); }); };
    addEventListener('resize', again);
    addEventListener('scroll', again, { passive: true, capture: true });
    return () => { removeEventListener('resize', again); removeEventListener('scroll', again, { capture: true }); cancelAnimationFrame(raf); };
  }, [measure]);

  useEffect(() => { if (!steps.length) close(); }, [steps.length, close]);
  if (!step || !box) return null;

  const last = i >= steps.length - 1;
  const below = box.bottom + GAP + card.h <= innerHeight - 8;
  const top = below ? box.bottom + GAP : Math.max(8, box.top - GAP - card.h);
  const left = Math.min(Math.max(12, box.left + box.width / 2 - card.w / 2), innerWidth - card.w - 12);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (!last) setI(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (i > 0) setI(i - 1); }
    else if (e.key === 'Tab') { // keep focus inside the card
      const items = [...(cardRef.current?.querySelectorAll<HTMLElement>('button') ?? [])];
      const first = items[0], end = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); end?.focus(); }
      else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first?.focus(); }
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[60]" onKeyDown={onKey}>
      <div className="fixed inset-0" onClick={close} aria-hidden />
      <div aria-hidden className="pointer-events-none fixed left-0 top-0 rounded-ui-md ring-2 ring-accent transition-transform duration-standard ease-standard"
        style={{ width: box.width + PAD * 2, height: box.height + PAD * 2, transform: `translate3d(${box.left - PAD}px, ${box.top - PAD}px, 0)`, boxShadow: '0 0 0 100vmax hsl(var(--fg) / 0.62)' }} />
      <div ref={cardRef} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text" data-tour-card
        className="card fixed w-[min(22rem,calc(100vw-1.5rem))] space-y-3 p-4 shadow-e3" style={{ left, top }}>
        <p className="text-xs font-medium text-muted-fg">{t('tour.of', { n: num(i + 1), total: num(steps.length) })}</p>
        <div key={step.id} className="anim-rise">
          <h2 id="tour-title" className="text-lg font-bold">{t(`tour.steps.${step.id}.t`)}</h2>
          <p id="tour-text" className="mt-1 text-sm text-muted-fg">{t(`tour.steps.${step.id}.d`)}</p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={close}>{t('tour.skip')}</Button>
          <div className="flex gap-2">
            {i > 0 && <Button type="button" variant="secondary" size="sm" onClick={() => setI(i - 1)}>{t('tour.back')}</Button>}
            <Button ref={next} type="button" size="sm" onClick={() => (last ? close() : setI(i + 1))}>{last ? t('tour.done') : t('tour.next')}</Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
