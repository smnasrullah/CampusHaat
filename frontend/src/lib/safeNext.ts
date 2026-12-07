/** Pages that would loop if the sign-in pages sent someone back to them. */
const LOOPS = ['/login', '/change-password', '/register'];
const ORIGIN = 'http://app.invalid';

/** The page to open after signing in, taken from ?next=. Only a path of this app: anything a browser could read as
 *  another site (a scheme, //host, backslashes, hidden control characters, ../ tricks) is dropped. */
export function safeNext(next: string | null): string | null {
  // eslint-disable-next-line no-control-regex -- browsers silently remove tabs and newlines from addresses
  if (!next || !next.startsWith('/') || next.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(next)) return null;
  let url: URL;
  try {
    url = new URL(next, ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== ORIGIN || url.pathname.startsWith('//')) return null;
  const path = url.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return LOOPS.includes(path) ? null : next;
}

/** `to` carrying ?next=, when there is a page worth returning to (the home page is not). */
export function withNext(to: string, next: string | null): string {
  const safe = safeNext(next);
  return safe && safe !== '/' ? `${to}?next=${encodeURIComponent(safe)}` : to;
}
