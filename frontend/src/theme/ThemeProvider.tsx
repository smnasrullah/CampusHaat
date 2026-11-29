import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/store/auth';

export type Mode = 'light' | 'dark' | 'system';
const Ctx = createContext<{ mode: Mode; setMode: (m: Mode) => void; dark: boolean }>({ mode: 'system', setMode: () => {}, dark: false });

/** The choice on this device (public/theme.js reads it before first paint). */
const KEY = 'ch-theme';
/** 'ok' = that choice and the account agree. Missing = chosen here and not yet saved to an account. */
const SYNCED = 'ch-theme-sync';

const isMode = (v: unknown): v is Mode => v === 'light' || v === 'dark' || v === 'system';
const get = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const put = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode: for this visit only */
  }
};
const stored = (): Mode | null => { const v = get(KEY); return isMode(v) ? v : null; };

/** profiles.theme, so the choice follows the person to their other devices. A failure is retried at the next sign-in. */
const saveToAccount = (theme: Mode) => {
  put(SYNCED, null);
  api.patch('/me', { theme }).then(() => put(SYNCED, 'ok')).catch(() => {});
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(() => stored() ?? 'system');
  const [sysDark, setSysDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const dark = mode === 'dark' || (mode === 'system' && sysDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    put(KEY, m);
    if (useAuth.getState().me) saveToAccount(m);
    else put(SYNCED, null);
  }, []);

  // on sign-in: a choice made here and not saved yet wins; otherwise this device takes the account's
  const userId = useAuth((s) => s.me?.id);
  useEffect(() => {
    const account = useAuth.getState().me?.profile?.theme;
    if (!userId || !isMode(account)) return;
    const local = stored();
    if (local && get(SYNCED) !== 'ok') {
      if (local === account) put(SYNCED, 'ok');
      else saveToAccount(local);
    } else {
      setModeState(account);
      put(KEY, account);
      put(SYNCED, 'ok');
    }
  }, [userId]);

  const value = useMemo(() => ({ mode, setMode, dark }), [mode, setMode, dark]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useTheme = () => useContext(Ctx);
