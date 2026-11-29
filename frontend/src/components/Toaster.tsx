import { clsx } from 'clsx';
import { AnimatePresence, LazyMotion, domAnimation, m } from 'framer-motion';
import { X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useEffectsEnabled } from '@/lib/effects';
import { dismissToast, toastStore, type Toast } from '@/lib/toast';

/** The visible messages. Loaded late (components/Deferred.tsx, which also announces them to screen readers),
 *  so framer-motion stays out of the first load. */
export default function Toaster() {
  const { t } = useTranslation();
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  const animate = useEffectsEnabled();
  const card = (x: Toast) => (
    <m.div
      key={x.id}
      initial={animate ? { opacity: 0, y: 12 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={animate ? { opacity: 0, y: 12 } : { opacity: 0, transition: { duration: 0 } }}
      className={clsx('pointer-events-auto flex items-center gap-3 rounded-[var(--radius)] border-2 bg-card py-2 pl-4 pr-1 text-sm shadow-soft', x.tone === 'success' ? 'border-success' : x.tone === 'danger' ? 'border-danger' : 'border-primary')}
    >
      <span className="min-w-0 flex-1">{x.text}</span>
      {x.action && <button type="button" className="btn btn-primary btn-sm" onClick={() => { x.action!.run(); dismissToast(x.id); }}>{x.action.label}</button>}
      <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={() => dismissToast(x.id)}><X className="h-4 w-4" aria-hidden /></button>
    </m.div>
  );
  const region = 'flex flex-col items-center gap-2';
  return (
    <LazyMotion features={domAnimation} strict>
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 mx-auto flex w-full max-w-md flex-col gap-2 px-4 lg:bottom-6">
        <div className={region}><AnimatePresence>{items.map(card)}</AnimatePresence></div>
      </div>
    </LazyMotion>
  );
}
