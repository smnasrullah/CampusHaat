import { clsx } from 'clsx';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { num } from '@/i18n';

export interface TabItem { id: string; label: string; badge?: number; panel: ReactNode }

/**
 * WAI-ARIA tabs: one tab stop, ← → Home End move and select, panels render once visited (and stay, keeping their
 * state). The underline slides by transform. Slots: the product page passes Details / Seller reviews / Ask the seller
 * today and can add product Q&A and product reviews later without changing this.
 */
export function Tabs({ tabs, label, value, onChange, className }: { tabs: TabItem[]; label: string; value?: string; onChange?: (id: string) => void; className?: string }) {
  const base = useId();
  const [own, setOwn] = useState(tabs[0]?.id);
  const current = value ?? own;
  const [visited, setVisited] = useState(() => new Set([current]));
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [bar, setBar] = useState({ x: 0, w: 0 });

  useLayoutEffect(() => {
    const el = current ? refs.current[current] : null;
    if (el) setBar({ x: el.offsetLeft, w: el.offsetWidth });
  }, [current, tabs]);

  const select = (id: string, focus = false) => {
    if (value === undefined) setOwn(id);
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
    onChange?.(id);
    if (focus) refs.current[id]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === current);
    const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(tabs[to].id, true);
  };

  return (
    <div className={className}>
      <div role="tablist" aria-label={label} onKeyDown={onKey} className="scroll-fade relative flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map((t) => (
          <button
            key={t.id} ref={(el) => { refs.current[t.id] = el; }} type="button" role="tab" id={`${base}-tab-${t.id}`}
            aria-selected={t.id === current} aria-controls={`${base}-panel-${t.id}`} tabIndex={t.id === current ? 0 : -1}
            onClick={() => select(t.id)}
            className={clsx('flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap px-4 text-sm font-semibold transition-colors duration-quick', t.id === current ? 'text-fg' : 'text-muted-fg hover:text-fg')}
          >
            {t.label}
            {!!t.badge && <span className="rounded-full bg-muted px-2 text-xs tabular-nums">{num(t.badge)}</span>}
          </button>
        ))}
        <span aria-hidden className="pointer-events-none absolute bottom-0 left-0 h-0.5 origin-left bg-primary transition-transform duration-standard ease-standard"
          style={{ width: 1, transform: `translateX(${bar.x}px) scaleX(${bar.w})` }} />
      </div>
      {tabs.map((t) => visited.has(t.id) && (
        <div key={t.id} role="tabpanel" id={`${base}-panel-${t.id}`} aria-labelledby={`${base}-tab-${t.id}`} hidden={t.id !== current} tabIndex={0} className="pt-4 outline-none">
          {t.panel}
        </div>
      ))}
    </div>
  );
}
