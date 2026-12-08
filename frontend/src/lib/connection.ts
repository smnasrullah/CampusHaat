/** Is the app connected? The browser's online flag plus the live socket (lib/realtime.tsx reports it here).
 *  components/ConnectionBanner.tsx says it: offline, reconnecting, then "back online" for a moment. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** idle: no socket wanted (signed out); open: connected; down: lost, the socket is trying again */
export type SocketState = 'idle' | 'open' | 'down';
export type Connection = 'online' | 'offline' | 'reconnecting' | 'back';

/** a socket blip shorter than this (a deploy, a proxy timeout) is not worth a banner */
export const RECONNECTING_AFTER_MS = 2000;
export const BACK_SHOWN_MS = 3000;

let socket: SocketState = 'idle';
const listeners = new Set<() => void>();
export const connection = {
  socket: () => socket,
  setSocket(next: SocketState) {
    if (socket === next) return;
    socket = next;
    listeners.forEach((l) => l());
  },
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};

const subscribeOnline = (l: () => void) => {
  addEventListener('online', l);
  addEventListener('offline', l);
  return () => { removeEventListener('online', l); removeEventListener('offline', l); };
};

export function useConnection(): Connection {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const sock = useSyncExternalStore(connection.subscribe, connection.socket);
  const [slow, setSlow] = useState(false);
  const [back, setBack] = useState(false);
  const troubled = useRef(false); // something was wrong and said so: say when it is right again

  useEffect(() => {
    if (!online || sock !== 'down') { setSlow(false); return; }
    if (troubled.current) { setSlow(true); return; } // just back from offline: the socket is the next thing to wait for
    const t = setTimeout(() => setSlow(true), RECONNECTING_AFTER_MS);
    return () => clearTimeout(t);
  }, [online, sock]);

  const bad = !online || slow;
  useEffect(() => {
    if (bad) { troubled.current = true; setBack(false); return; }
    if (!troubled.current) return;
    troubled.current = false;
    setBack(true);
    const t = setTimeout(() => setBack(false), BACK_SHOWN_MS);
    return () => clearTimeout(t);
  }, [bad]);

  if (!online) return 'offline';
  if (slow) return 'reconnecting';
  return back ? 'back' : 'online';
}
