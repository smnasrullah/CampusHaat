import { motion, useMotionValueEvent, useScroll } from 'framer-motion';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, OrderStatusBadge } from '@/components/ui';
import { num } from '@/i18n';
import { useInView } from '@/lib/useInView';
import { statusAt, stepKey, type Flow } from './flows';
import { Backdrop, Scene } from './Scenes';

const STEP_MS = 4200;
/** In `page` mode each step owns this much scrolling. */
const SCROLL_PER_STEP = 55; // svh
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The animated story of one flow. `page`: a tall track with a sticky stage; scrolling moves through the steps.
 * `compact` (home): no scroll track, the steps advance by themselves while it is on screen, and stop when it is not.
 * Prev / next / dots / arrow keys / play / pause / replay work in both. The step is one number; the scene, the words and
 * the status chip all follow it.
 */
export function Storyboard({ flow, mode }: { flow: Flow; mode: 'page' | 'compact' }) {
  const Title = mode === 'page' ? 'h2' : 'h3'; // under the page's h1 or under the home section's h2
  const { t } = useTranslation();
  const steps = flow.steps;
  const n = steps.length;
  const page = mode === 'page';
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(!page);
  const [hold, setHold] = useState(false); // the pointer or focus is on the stage: do not move under it
  const track = useRef<HTMLDivElement>(null);
  const jumping = useRef(0); // until this time the scroll is our own smooth scroll to a step: its passing positions must not change the step back
  const { ref: stageRef, live } = useInView<HTMLDivElement>();

  const { scrollYProgress } = useScroll({ target: track, offset: ['start start', 'end end'] });
  useMotionValueEvent(scrollYProgress, 'change', (p) => { if (page && performance.now() > jumping.current) setIdx(clamp(Math.floor(p * n), 0, n - 1)); });

  const goTo = useCallback((i: number) => {
    const to = clamp(i, 0, n - 1);
    setIdx(to);
    const el = track.current;
    if (!page || !el) return;
    jumping.current = performance.now() + 1100;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const range = el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: top + ((to + 0.5) / n) * range, behavior: 'smooth' });
  }, [n, page]);

  useEffect(() => { // play: the next step every few seconds, while visible and not held; stops on the last one
    if (!playing || !live || hold) return;
    if (idx >= n - 1) { setPlaying(false); return; }
    const timer = window.setTimeout(() => goTo(idx + 1), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, live, hold, idx, n, goTo]);

  useEffect(() => { // a person scrolling or pressing keys takes over from play
    if (!playing || !page) return;
    const stop = () => setPlaying(false);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchmove', stop, { passive: true });
    return () => { window.removeEventListener('wheel', stop); window.removeEventListener('touchmove', stop); };
  }, [playing, page]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLElement && e.target.closest('button,a,input,select,textarea') && (e.key === 'Enter' || e.key === ' ')) return;
    const move = { ArrowRight: idx + 1, ArrowDown: idx + 1, PageDown: idx + 1, ArrowLeft: idx - 1, ArrowUp: idx - 1, PageUp: idx - 1, Home: 0, End: n - 1 }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    setPlaying(false);
    goTo(move);
  };

  const step = steps[idx];
  const key = stepKey(flow, step);
  const { current, previous } = statusAt(steps, idx);
  const ended = idx === n - 1;
  const tick = (label: string, onClick: () => void, icon: React.ReactNode, disabled = false) => (
    <Button type="button" variant="secondary" size="sm" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="!px-3">{icon}</Button>
  );

  const stage = (
    <div ref={stageRef} onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}
      role="group" aria-label={t('how.stage')} tabIndex={0} onKeyDown={onKey}
      className="grid h-full content-center items-center gap-4 rounded-ui-lg outline-offset-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-8">
      <div className="order-2 space-y-4 lg:order-1">
        <p className="text-sm font-medium text-muted-fg" aria-hidden>{t('how.stepOf', { n: num(idx + 1), total: num(n) })}</p>
        <div key={step.id} className="anim-rise flex gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-xl font-bold text-primary-fg" aria-hidden>{num(idx + 1)}</span>
          <div className="min-w-0">
            <Title className="text-xl font-bold leading-snug sm:text-2xl">{t(`${key}.t`)}</Title>
            <p className="mt-1.5 text-muted-fg sm:text-lg">{t(`${key}.d`)}</p>
          </div>
        </div>
        <div className="flex min-h-9 flex-wrap items-center gap-2">
          {current && <span className="sr-only">{t('how.status')}: </span>}
          {previous && <span className="opacity-60"><OrderStatusBadge status={previous} /></span>}
          {previous && <span className="text-muted-fg" aria-hidden>→</span>}
          {current && <span key={current} className="anim-pop"><OrderStatusBadge status={current} /></span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tick(t('how.prev'), () => { setPlaying(false); goTo(idx - 1); }, <ChevronLeft className="h-4 w-4" aria-hidden />, idx === 0)}
          {tick(t('how.next'), () => { setPlaying(false); goTo(idx + 1); }, <ChevronRight className="h-4 w-4" aria-hidden />, ended)}
          {ended
            ? tick(t('how.replay'), () => { goTo(0); setPlaying(true); }, <RotateCcw className="h-4 w-4" aria-hidden />)
            : tick(playing ? t('how.pause') : t('how.play'), () => setPlaying((p) => !p), playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />)}
          <ol className="flex items-center" aria-label={t('how.steps')}>
            {steps.map((s, i) => (
              <li key={s.id}>
                <button type="button" onClick={() => { setPlaying(false); goTo(i); }} aria-label={t('how.goTo', { n: num(i + 1) })} aria-current={i === idx ? 'step' : undefined} className="grid h-11 w-6 place-items-center">
                  <span className={`block rounded-full transition-[background-color,transform] duration-quick ${i === idx ? 'h-2.5 w-2.5 bg-primary' : i < idx ? 'h-2 w-2 bg-primary/50' : 'h-2 w-2 bg-border'}`} />
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="order-1 lg:order-2">
        <svg viewBox="0 0 480 320" className="aspect-[3/2] max-h-[44svh] w-full rounded-ui-lg bg-surface-2 lg:max-h-[62svh]" aria-hidden focusable="false">
          <Backdrop still={false} />
          <motion.g key={step.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}><Scene name={step.scene} /></motion.g>
        </svg>
      </div>
    </div>
  );

  return (
    <div ref={track} style={page ? { height: `calc(100svh + ${n * SCROLL_PER_STEP}svh)` } : undefined}>
      <p className="sr-only" aria-live="polite">{t('how.stepOf', { n: num(idx + 1), total: num(n) })}: {t(`${key}.t`)}</p>
      {page
        ? <div className="sticky top-[var(--header-h)] flex items-center py-3" style={{ height: 'calc(100svh - var(--header-h))' }}>{stage}</div>
        : <div className="min-h-[30rem] py-2 lg:min-h-[26rem]">{stage}</div>}
    </div>
  );
}
