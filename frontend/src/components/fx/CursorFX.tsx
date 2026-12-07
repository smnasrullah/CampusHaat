import { useEffect, useRef } from 'react';
import { usePointerEffects } from '@/lib/effects';
import { CURSOR_LIGHT, over, parseColor, toneFor, type RGB, type Tone } from '@/lib/cursorTone';

/** Under the pointer: what the ring does. */
type Mode = 'default' | 'hot' | 'text' | 'off' | 'system';

const HOT = 'a,button,[role=button],summary,label,select,input[type=checkbox],input[type=radio],input[type=range],input[type=button],input[type=submit],input[type=file],[data-cursor=hot]';
const TEXT = 'input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=file],[type=color],[type=image]),textarea,[contenteditable=""],[contenteditable=true]';
const OFF = ':disabled,[aria-disabled=true]';
/** Elements that hand the pointer to something else: only the system cursor shows (iframes get no pointer events from us at all). */
const SYSTEM = 'iframe,[data-cursor=system]';
/** Where one flat colour says nothing about what is behind the ring. */
const BUSY = 'img,video,canvas,picture,svg,[data-cursor=busy]';

function modeOf(el: Element | null): Mode {
  if (!el) return 'default';
  if (el.closest(SYSTEM)) return 'system';
  if (el.closest(OFF)) return 'off';
  if (el.closest(TEXT)) return 'text';
  if (el.closest(HOT)) return 'hot';
  return 'default';
}

/** The page's own colour when nothing opaque is found: what the browser paints under `<html>`. */
const canvasColor = (): RGB => (document.documentElement.classList.contains('dark') ? [15, 19, 26] : [255, 255, 255]);

/** The colour a ring would sit on at `el`: its own background and its ancestors', composited, with a flag for images and gradients. */
function backgroundOf(el: Element): { rgb: RGB; busy: boolean } {
  let busy = !!el.closest(BUSY);
  const layers: [number, number, number, number][] = [];
  for (let n: Element | null = el; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.backgroundImage !== 'none') busy = true;
    const c = parseColor(cs.backgroundColor);
    if (c && c[3] > 0) {
      layers.push(c);
      if (c[3] >= 0.99) break;
    }
  }
  let rgb = canvasColor();
  for (let i = layers.length - 1; i >= 0; i--) rgb = over(layers[i], rgb);
  return { rgb, busy };
}

/**
 * A two-tone ring and a dot that follow a mouse and stay visible on any background, in both themes:
 *  - the ring is white or ink (whichever reads at 4.5:1 on the colour under the pointer) with a halo of the other tone on both sides;
 *    on photos, gradients and mid tones it is white with a dark halo, which cannot vanish (white or ink always reaches 3:1);
 *  - it grows over things you can press, shrinks while you press, becomes an I-beam bar over text fields (the system
 *    I-beam stays), turns dashed over disabled controls and hides over iframes and `[data-cursor=system]` zones (the admin console).
 * The system cursor is never hidden. Not mounted for touch, reduced motion or the "Reduce effects" setting, so it then costs nothing.
 * Only `transform` changes per frame (compositor work); the colour under the pointer is read when the element under it
 * changes, once per frame at most, and the loop stops when the ring has caught up. The layer sits in the browser's top layer,
 * so it stays above modal dialogs.
 */
function Pointer() {
  const glow = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = layer.current!;
    const cache = new WeakMap<Element, { key: string; tone: Tone }>();
    let tx = innerWidth / 2, ty = innerHeight / 3, x = tx, y = ty, raf = 0, dirty = true, openDialogs = -1;
    try { root.showPopover(); } catch { /* no Popover API: the layer's z-index keeps it on top of the page, not of dialogs */ }

    const at = (el: HTMLElement | null, px: number, py: number) => { if (el) el.style.transform = `translate3d(${px}px, ${py}px, 0)`; };
    const toneAt = (el: Element): Tone => {
      const key = `${document.documentElement.className}|${document.documentElement.dataset.role ?? ''}`;
      const hit = cache.get(el);
      if (hit?.key === key) return hit.tone;
      const { rgb, busy } = backgroundOf(el);
      const tone = toneFor(rgb, busy);
      cache.set(el, { key, tone });
      return tone;
    };
    const sample = () => {
      dirty = false;
      // a dialog opened or closed since: put the layer back on top of it
      const dialogs = document.querySelectorAll('dialog[open]').length;
      if (dialogs !== openDialogs) {
        if (openDialogs !== -1) { try { root.hidePopover(); root.showPopover(); } catch { /* no Popover API */ } }
        openDialogs = dialogs;
      }
      const el = document.elementFromPoint(tx, ty);
      root.dataset.mode = modeOf(el);
      root.dataset.tone = el ? toneAt(el) : toneFor(CURSOR_LIGHT, true);
    };
    const frame = () => {
      if (dirty) sample();
      x += (tx - x) * 0.2; // ease toward the pointer
      y += (ty - y) * 0.2;
      at(dot.current, tx, ty);
      at(ring.current, x, y);
      at(glow.current, x, y);
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.3 || dirty ? requestAnimationFrame(frame) : 0;
    };
    const wake = () => { raf ||= requestAnimationFrame(frame); };

    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (!root.classList.contains('is-ready')) { x = tx = e.clientX; y = ty = e.clientY; root.classList.add('is-ready'); }
      tx = e.clientX; ty = e.clientY;
      root.classList.remove('is-away', 'is-typing');
      wake();
    };
    const over_ = (e: PointerEvent) => { if (e.pointerType !== 'touch') { dirty = true; wake(); } };
    const down = (e: PointerEvent) => { if (e.pointerType !== 'touch') root.classList.add('is-down'); };
    const up = () => root.classList.remove('is-down');
    const leave = (e: MouseEvent) => { if (!e.relatedTarget) root.classList.add('is-away'); };
    const type = (e: KeyboardEvent) => { if (root.dataset.mode === 'text' && e.key.length === 1) root.classList.add('is-typing'); };
    const scrolled = () => { dirty = true; wake(); };

    addEventListener('pointermove', move, { passive: true });
    addEventListener('pointerover', over_, { passive: true });
    addEventListener('pointerdown', down, { passive: true });
    addEventListener('pointerup', up, { passive: true });
    addEventListener('pointercancel', up, { passive: true });
    addEventListener('scroll', scrolled, { passive: true, capture: true });
    document.addEventListener('mouseout', leave);
    addEventListener('keydown', type);
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerover', over_);
      removeEventListener('pointerdown', down);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      removeEventListener('scroll', scrolled, { capture: true });
      document.removeEventListener('mouseout', leave);
      removeEventListener('keydown', type);
      cancelAnimationFrame(raf);
      try { root.hidePopover(); } catch { /* not shown */ }
    };
  }, []);

  return (
    <>
      <div ref={glow} className="fx-glow" aria-hidden />
      <div ref={layer} popover="manual" className="cursor-layer" data-mode="default" data-tone="dual" aria-hidden>
        <div ref={ring} className="cursor-ring" />
        <div ref={dot} className="cursor-dot" />
      </div>
    </>
  );
}

export function CursorFX() {
  return usePointerEffects() ? <Pointer /> : null;
}
