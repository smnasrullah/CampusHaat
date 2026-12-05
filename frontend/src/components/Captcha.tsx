import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { preconnect } from '@/lib/preconnect';

/** Public auth settings from GET /auth/config (no secrets). */
export interface AuthConfig { captcha: 'disabled' | 'turnstile'; turnstile_site_key: string | null; email_otp_minutes: number; registration_hours: number }

export function useAuthConfig() {
  return useQuery({ queryKey: ['auth-config'], queryFn: async () => (await api.get<AuthConfig>('/auth/config')).data, staleTime: 10 * 60_000 });
}

/** Header for endpoints that check a CAPTCHA. Tokens are single-use: re-mount <Captcha> (change its key) after each request. */
export const captchaHeaders = (token: string | null) => (token ? { headers: { 'X-Captcha-Token': token } } : undefined);

interface Turnstile {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
}
declare global { interface Window { turnstile?: Turnstile } }

let loader: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  preconnect('https://challenges.cloudflare.com');
  loader ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loader = null; reject(new Error('turnstile')); };
    document.head.appendChild(s);
  });
  return loader;
}

/** Cloudflare Turnstile widget. Renders nothing when the server has CAPTCHA disabled (dev, tests). */
export function Captcha({ onToken }: { onToken: (token: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const cfg = useAuthConfig();
  const el = useRef<HTMLDivElement>(null);
  const key = cfg.data?.captcha === 'turnstile' ? cfg.data.turnstile_site_key : null;

  useEffect(() => {
    if (!key || !el.current) return;
    let id: string | null = null;
    let dead = false;
    loadTurnstile().then(() => {
      if (dead || !el.current || !window.turnstile) return;
      id = window.turnstile.render(el.current, {
        sitekey: key,
        language: i18n.language === 'bn' ? 'bn' : 'en',
        theme: 'auto',
        callback: (tok: string) => onToken(tok),
        'expired-callback': () => onToken(null),
        'error-callback': () => onToken(null),
      });
    }).catch(() => onToken(null));
    return () => { dead = true; if (id && window.turnstile) window.turnstile.remove(id); };
  }, [key, i18n.language, onToken]);

  if (!key) return null;
  return <div><p className="mb-2 text-xs text-muted-fg">{t('auth.captchaHint')}</p><div ref={el} className="min-h-[65px]" /></div>;
}
