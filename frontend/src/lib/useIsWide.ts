import { useCallback, useSyncExternalStore } from 'react';

/** Whether the screen matches a media query (default: wide enough for a table), following changes. */
export function useIsWide(query = '(min-width: 768px)'): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const list = matchMedia(query);
    list.addEventListener('change', changed);
    return () => list.removeEventListener('change', changed);
  }, [query]);
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}
