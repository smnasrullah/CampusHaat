const done = new Set<string>();

/** Open the connection to another origin (photo storage, CAPTCHA) before the first request to it. */
export function preconnect(url: string): void {
  if (typeof document === 'undefined' || !url.startsWith('https://')) return;
  const origin = new URL(url).origin;
  if (origin === location.origin || done.has(origin)) return;
  done.add(origin);
  document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'preconnect', href: origin }));
}
