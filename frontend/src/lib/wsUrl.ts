/** Where the live socket connects (lib/realtime.tsx).
 *
 *  VITE_WS_BASE (e.g. wss://campushaat-api.onrender.com) sends the socket straight to the API host. It is needed when
 *  the page host only rewrites HTTP: a Vercel rewrite drops the Upgrade header, so the API gets a plain GET and answers
 *  404, and the socket never opens. HTTP stays on the page origin (/api/v1, first-party cookies); the socket needs no
 *  cookie, because it signs in with a single-use ticket fetched over that HTTP. Unset: the page origin (Vite dev server
 *  and the nginx image both pass the upgrade on). */
export const WS_PATH = '/api/v1/ws';

export function wsUrl(base: string | undefined = import.meta.env.VITE_WS_BASE, page: URL = new URL(location.href)): string {
  const url = new URL(WS_PATH, base?.trim() ? base.trim() : page.origin);
  const secure = page.protocol === 'https:' || url.protocol === 'https:' || url.protocol === 'wss:';
  url.protocol = secure ? 'wss:' : 'ws:'; // never ws:// from an https page: mixed content is blocked
  return url.toString();
}
