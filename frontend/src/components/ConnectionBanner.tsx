/** A slim line under the header: offline (messages wait and send by themselves), reconnecting, back online. */
import clsx from 'clsx';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConnection } from '@/lib/connection';

const LOOK = {
  offline: { icon: WifiOff, cls: 'bg-fg text-bg', key: 'conn.offline' },
  reconnecting: { icon: RefreshCw, cls: 'bg-warn text-bg', key: 'conn.reconnecting' },
  back: { icon: Wifi, cls: 'bg-success text-success-fg', key: 'conn.back' },
} as const;

export function ConnectionBanner() {
  const { t } = useTranslation();
  const state = useConnection();
  const look = state === 'online' ? null : LOOK[state];
  return (
    <div role="status" aria-live="polite">
      {look && (
        <p data-connection={state} className={clsx('fixed inset-x-0 top-[var(--header-h)] z-50 flex items-center justify-center gap-2 px-4 py-1.5 text-center text-sm font-medium', look.cls)}>
          <look.icon className={clsx('h-4 w-4 shrink-0', state === 'reconnecting' && 'motion-safe:animate-spin')} aria-hidden />
          {t(look.key)}
        </p>
      )}
    </div>
  );
}
