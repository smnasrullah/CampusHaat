/** Installable app: the service worker, the install offer and "new version". Offline is components/ConnectionBanner.tsx. */
import { useEffect } from 'react';
import i18n from '@/i18n';
import { toast } from '@/lib/toast';

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const ASKED = 'ch-install-asked';
// an offer made before this code arrived is kept by components/Deferred.tsx
let installOffer: InstallEvent | null = null;

let registered = false;
async function registerWorker() {
  if (registered || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  registered = true;
  let registerSW: typeof import('virtual:pwa-register').registerSW;
  try {
    ({ registerSW } = await import('virtual:pwa-register'));
  } catch {
    registered = false; // offline before the worker's code arrived: try again when the connection is back
    addEventListener('online', () => void registerWorker(), { once: true });
    return;
  }
  // never reload on our own: someone may be half way through a form
  const update = registerSW({ onNeedRefresh: () => toast.ask(i18n.t('pwa.newVersion'), i18n.t('pwa.reload'), () => void update(true)) });
}

export default function Pwa() {
  useEffect(() => {
    void registerWorker();
    const offer = () => {
      let asked = false;
      try { asked = localStorage.getItem(ASKED) === '1'; } catch { /* private mode */ }
      if (!installOffer || asked) return;
      try { localStorage.setItem(ASKED, '1'); } catch { /* private mode */ }
      toast.ask(i18n.t('pwa.install'), i18n.t('pwa.installCta'), () => { void installOffer?.prompt(); });
    };
    const capture = (e: Event) => { e.preventDefault(); installOffer = e as InstallEvent; offer(); };
    addEventListener('beforeinstallprompt', capture);
    installOffer ??= (window.chInstallOffer as InstallEvent | undefined) ?? null;
    offer();
    return () => removeEventListener('beforeinstallprompt', capture);
  }, []);
  return null;
}
