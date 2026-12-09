/** A slim line under the header: offline (messages wait and send by themselves), the server waking up, back online.
 *  Never about the live socket: see lib/connection.ts. */
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Hourglass, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useConnection } from '@/lib/connection';

const LOOK = {
  offline: { icon: WifiOff, cls: 'bg-fg text-bg', key: 'conn.offline' },
  waking: { icon: Hourglass, cls: 'bg-warn text-bg', key: 'conn.waking' },
  back: { icon: Wifi, cls: 'bg-success text-success-fg', key: 'conn.back' },
} as const;

export function ConnectionBanner() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const state = useConnection();
  const was = useRef(state);
  useEffect(() => {
    // the server answers again: whatever failed while it slept loads now, without a reload
    if (was.current === 'waking' && state !== 'waking' && state !== 'offline') void qc.invalidateQueries();
    was.current = state;
  }, [state, qc]);

  const look = state === 'online' ? null : LOOK[state];
  return (
    <div role="status" aria-live="polite">
      {look && (
        <div data-connection={state} className={clsx('fixed inset-x-0 top-[var(--header-h)] z-50 text-sm font-medium', look.cls)}>
          <p className="flex items-center justify-center gap-2 px-4 py-1.5 text-center">
            <look.icon className="h-4 w-4 shrink-0" aria-hidden />
            {t(look.key)}
          </p>
          {state === 'waking' && <div className="h-0.5 w-full bg-bg/40 motion-safe:animate-pulse" aria-hidden />}
        </div>
      )}
    </div>
  );
}
