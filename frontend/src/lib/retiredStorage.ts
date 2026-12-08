/** Browser storage keys that features no longer use. Removed once at start-up so nothing is left behind on the device. */
export const RETIRED_KEYS = ['ch-tour-seen'] as const;

export function clearRetiredStorage(storage: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage): void {
  try { RETIRED_KEYS.forEach((k) => storage?.removeItem(k)); } catch { /* private mode: nothing was stored */ }
}
