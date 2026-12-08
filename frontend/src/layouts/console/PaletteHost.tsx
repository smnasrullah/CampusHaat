/** Ctrl / ⌘ K anywhere in a console, or the "ch:palette" event (the search buttons), opens the command palette.
 *  The palette (and its `cmdk` library) is only fetched the first time it is wanted. */
import { lazy, Suspense, useEffect, useState } from 'react';
import type { NavGroup, QuickAction } from '../app/navConfig';

const CommandPalette = lazy(() => import('./CommandPalette'));
export const PALETTE_EVENT = 'ch:palette';
export const openPalette = () => window.dispatchEvent(new Event(PALETTE_EVENT));

export function PaletteHost({ groups, actions }: { groups: NavGroup[]; actions: QuickAction[] }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const show = () => { setSeen(true); setOpen(true); };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSeen(true); setOpen((v) => !v); }
    };
    addEventListener('keydown', onKey);
    addEventListener(PALETTE_EVENT, show);
    return () => { removeEventListener('keydown', onKey); removeEventListener(PALETTE_EVENT, show); };
  }, []);
  return seen ? <Suspense fallback={null}><CommandPalette open={open} onClose={() => setOpen(false)} groups={groups} actions={actions} /></Suspense> : null;
}
