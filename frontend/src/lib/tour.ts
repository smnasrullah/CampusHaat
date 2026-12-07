/** The guided tour: who asked for it, and whether it was offered before. The overlay itself is features/tour/Tour.tsx. */
const SEEN = 'ch-tour-seen';
export const TOUR_EVENT = 'ch-tour';

export function tourSeen(): boolean {
  try { return localStorage.getItem(SEEN) === '1'; } catch { return true; /* private mode: never nag */ }
}
export function markTourSeen(): void {
  try { localStorage.setItem(SEEN, '1'); } catch { /* private mode */ }
}
/** From any "Take a tour" button. */
export const startTour = (): void => { window.dispatchEvent(new Event(TOUR_EVENT)); };
