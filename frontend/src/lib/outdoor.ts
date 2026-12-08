/** Outdoor mode: stronger colours for reading in sunlight. A choice of this phone, not of the account. */
import { useEffect, useSyncExternalStore } from 'react';

const KEY = 'ch-outdoor';
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let on = read();

export function setOutdoor(next: boolean) {
  on = next;
  try { localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* private mode: this visit only */ }
  listeners.forEach((f) => f());
}

export const useOutdoor = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => on);

/** The delivery shell calls this: the stronger tokens apply only while it is on screen. */
export function useOutdoorSkin(active: boolean) {
  const wanted = useOutdoor();
  useEffect(() => {
    if (!active || !wanted) return;
    document.documentElement.dataset.contrast = 'high';
    return () => { delete document.documentElement.dataset.contrast; };
  }, [active, wanted]);
}
