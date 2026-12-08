/** Things that must not compete with the first screen: the toast animation and the service worker (whose precache
 *  downloads the whole app shell). They load shortly after the page, or at once if a message is waiting. */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { toastStore } from '@/lib/toast';
import { ConnectionBanner } from './ConnectionBanner';

// offline on a first visit (no service worker yet) a chunk cannot load: render nothing rather than break the page
const none = { default: (): ReactNode => null };
const Toaster = lazy((): Promise<{ default: ComponentType }> => import('./Toaster').catch(() => none));
const Pwa = lazy((): Promise<{ default: ComponentType }> => import('./Pwa').catch(() => none));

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
  const say = (danger: boolean) => items.filter((x) => (x.tone === 'danger') === danger).map((x) => <p key={x.id}>{x.text}</p>);
  return (
    <>
      {/* live regions are on the page from the first render, so nothing said in them is missed */}
      <div role="status" aria-live="polite" className="sr-only">{say(false)}</div>
      <div role="alert" aria-live="assertive" className="sr-only">{say(true)}</div>
      <ConnectionBanner />
      <Suspense fallback={null}>
        {(settled || items.length > 0) && <Toaster />}
        {settled && <Pwa />}
      </Suspense>
    </>
  );
}
