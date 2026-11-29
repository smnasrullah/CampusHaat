/** Whether decorative motion and pointer effects should run: needs the in-app switch on and no OS "reduce motion". */
import { useSyncExternalStore } from 'react';

const KEY = 'ch-effects';
const listeners = new Set<() => void>();
const query = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q) : null);
const motion = query('(prefers-reduced-motion: reduce)');
const finePointer = query('(hover: hover) and (pointer: fine)');

const read = (): boolean => { try { return localStorage.getItem(KEY) === 'off'; } catch { return false; } };
let reduced = read();
const apply = () => { if (typeof document !== 'undefined') document.documentElement.dataset.effects = reduced ? 'off' : 'on'; };
apply();

const changed = () => listeners.forEach((l) => l());
motion?.addEventListener('change', changed);
finePointer?.addEventListener('change', changed);

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function setReduceEffects(on: boolean) {
  reduced = on;
  try { localStorage.setItem(KEY, on ? 'off' : 'on'); } catch { /* private mode: for this visit only */ }
  apply();
  changed();
}

/** The stored "reduce effects" switch. */
export const useReduceEffects = () => useSyncExternalStore(subscribe, () => reduced);
/** Animation allowed at all. */
export const useEffectsEnabled = () => useSyncExternalStore(subscribe, () => !reduced && !motion?.matches);
/** Pointer-following effects: also needs a mouse or trackpad. */
export const usePointerEffects = () => useSyncExternalStore(subscribe, () => !reduced && !motion?.matches && !!finePointer?.matches);
