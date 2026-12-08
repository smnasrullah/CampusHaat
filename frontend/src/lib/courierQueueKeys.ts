/** Where queued courier taps live. Apart from the queue so sign-out (in the main bundle) need not load it. */
export const QUEUE_PREFIX = 'ch-courier-queue:';

export function forgetCourierTaps(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(QUEUE_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    /* private mode: nothing was stored */
  }
}
