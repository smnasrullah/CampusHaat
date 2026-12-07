/** Things that must not compete with the first screen: the toast animation and the service worker (whose precache
 *  downloads the whole app shell). They load shortly after the page, or at once if a message is waiting. */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import i18n from '@/i18n';
import { markTourSeen, startTour, tourSeen, TOUR_EVENT } from '@/lib/tour';
import { toast, toastStore } from '@/lib/toast';

const Toaster = lazy(() => import('./Toaster'));
const Pwa = lazy(() => import('./Pwa'));
const Tour = lazy(() => import('@/features/tour/Tour'));

// the browser offers installation once, early: keep the offer until the PWA code arrives
if (typeof window !== 'undefined') {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.chInstallOffer = e; });
}
declare global { interface Window { chInstallOffer?: Event } }

const SETTLE_MS = 3000;

function useSettled(): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let timer = 0;
    const start = () => { timer = window.setTimeout(() => setSettled(true), SETTLE_MS); };
    if (document.readyState === 'complete') start();
    else addEventListener('load', start, { once: true });
    return () => { removeEventListener('load', start); clearTimeout(timer); };
  }, []);
  return settled;
}

export function Deferred() {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  const settled = useSettled();
  const [touring, setTouring] = useState(false);
  useEffect(() => { // any "Take a tour" button; the overlay's code loads only now
    const open = () => setTouring(true);
    addEventListener(TOUR_EVENT, open);
    return () => removeEventListener(TOUR_EVENT, open);
  }, []);
  useEffect(() => { // first visit, on the home page: offer it once (a toast that can be dismissed), then never again
    if (!settled || tourSeen() || location.pathname !== '/') return;
    markTourSeen();
    toast.ask(i18n.t('tour.offer'), i18n.t('tour.start'), startTour);
  }, [settled]);
  const say = (danger: boolean) => items.filter((x) => (x.tone === 'danger') === danger).map((x) => <p key={x.id}>{x.text}</p>);
  return (
    <>
      {/* live regions are on the page from the first render, so nothing said in them is missed */}
      <div role="status" aria-live="polite" className="sr-only">{say(false)}</div>
      <div role="alert" aria-live="assertive" className="sr-only">{say(true)}</div>
      <Suspense fallback={null}>
        {(settled || items.length > 0) && <Toaster />}
        {settled && <Pwa />}
        {touring && <Tour onClose={() => setTouring(false)} />}
      </Suspense>
    </>
  );
}
