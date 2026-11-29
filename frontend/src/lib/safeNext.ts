/** The page to open after signing in, taken from ?next=. Only a path of this app, and never the sign-in or
 *  forced password-change pages (that loop showed the password form again after it had been changed). */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  const path = next.split(/[?#]/)[0];
  return ['/login', '/change-password', '/register'].includes(path) ? null : next;
}
