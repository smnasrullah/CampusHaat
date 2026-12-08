/** Mounted with the courier's shell, on every page: sends queued steps when the network returns. */
import { useEffect } from 'react';
import { useCourierQueue } from './useCourierQueue';

const RETRY_MS = 15_000;

export default function CourierSync() {
  const { pending, flush } = useCourierQueue();
  const waiting = pending.length > 0;
  useEffect(() => {
    if (!waiting) return;
    void flush();
    const again = () => void flush();
    addEventListener('online', again);
    const timer = setInterval(again, RETRY_MS);
    return () => { removeEventListener('online', again); clearInterval(timer); };
  }, [waiting, flush]);
  return null;
}
