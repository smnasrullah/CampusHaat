/** Installable app: the service worker, the install offer, "new version" and "you are offline". */
import { WifiOff } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { toast } from '@/lib/toast';

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const ASKED = 'ch-install-asked';
// an offer made before this code arrived is kept by components/Deferred.tsx
let installOffer: InstallEvent | null = null;
const subscribe = (l: () => void) => { addEventListener('online', l); addEventListener('offline', l); return () => { removeEventListener('online', l); removeEventListener('offline', l); }; };

let registered = false;
async function registerWorker() {
  if (registered || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  registered = true;
  const { registerSW } = await import('virtual:pwa-register');
  // never reload on our own: someone may be half way through a form
  const update = registerSW({ onNeedRefresh: () => toast.ask(i18n.t('pwa.newVersion'), i18n.t('pwa.reload'), () => void update(true)) });
}

export default function Pwa() {
  const { t } = useTranslation();
  const online = useSyncExternalStore(subscribe, () => navigator.onLine);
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
  return (
    <div role="status" aria-live="polite">
      {!online && <p className="fixed inset-x-0 top-[var(--header-h)] z-50 flex items-center justify-center gap-2 bg-fg px-4 py-2 text-center text-sm font-medium text-bg"><WifiOff className="h-4 w-4 shrink-0" aria-hidden />{t('pwa.offline')}</p>}
    </div>
  );
}
