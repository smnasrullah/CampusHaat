/** Is the app connected? Two signals only: the browser's online flag and whether the HTTP API answers
 *  (lib/serverStatus.ts). components/ConnectionBanner.tsx says it: offline, server waking up, then "back online".
 *
 *  The live socket is deliberately NOT a signal here. When it cannot connect but HTTP works, nothing is wrong for the
 *  user: the app polls instead (lib/realtime.tsx) and the messenger shows a quiet "live updates paused" dot. Phase 24:
 *  a socket that could never open on the hosted site kept this line on "Reconnecting…" while every page loaded fine. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { serverStatus } from './serverStatus';

export type Connection = 'online' | 'offline' | 'waking' | 'back';

/** a problem that clears is still shown this long, so a flapping connection does not flicker */
export const HIDE_AFTER_MS = 1000;
export const BACK_SHOWN_MS = 3000;

const subscribeOnline = (l: () => void) => {
  addEventListener('online', l);
  addEventListener('offline', l);
  return () => { removeEventListener('online', l); removeEventListener('offline', l); };
};

type Trouble = 'offline' | 'waking' | null;

export function useConnection(): Connection {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const api = useSyncExternalStore(serverStatus.subscribe, serverStatus.phase);
  const now: Trouble = !online ? 'offline' : api !== 'ok' ? 'waking' : null;
  const [shown, setShown] = useState<Trouble>(now);
  const [back, setBack] = useState(false);
  const troubled = useRef(false); // something was wrong and said so: say when it is right again

  useEffect(() => {
    if (now) {
      troubled.current = true;
      setBack(false);
      setShown(now);
      return;
    }
    if (!troubled.current) return;
    const hide = setTimeout(() => {
      troubled.current = false;
      setShown(null);
      setBack(true);
    }, HIDE_AFTER_MS);
    return () => clearTimeout(hide);
  }, [now]);

  useEffect(() => {
    if (!back) return;
    const t = setTimeout(() => setBack(false), BACK_SHOWN_MS);
    return () => clearTimeout(t);
  }, [back]);

  return now ?? shown ?? (back ? 'back' : 'online');
}
