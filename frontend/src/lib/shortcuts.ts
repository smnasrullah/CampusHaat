/** Keyboard shortcuts (pure part). */
export const SHORTCUT_PAGES: Record<string, string> = {
  d: '/admin', k: '/admin/kyc', p: '/admin/payments', o: '/admin/orders', a: '/admin/applications', y: '/admin/recovery', w: '/admin/payouts', f: '/admin/refunds',
  c: '/admin/reconciliation', u: '/admin/users', r: '/admin/reports', t: '/admin/contracts', l: '/admin/rules', g: '/admin/audit', n: '/admin/admins',
};

export const USER_SHORTCUT_PAGES: Record<string, string> = {
  h: '/app', o: '/app/orders', s: '/app/sales', l: '/app/listings', m: '/app/messages', n: '/app/notifications', p: '/app/posts', b: '/browse',
};

export type Shortcut = { kind: 'prefix' } | { kind: 'go'; to: string } | { kind: 'help' } | { kind: 'search' } | { kind: 'rows' };

export function shortcutFor(key: string, afterG: boolean, pages = SHORTCUT_PAGES): Shortcut | null {
  if (afterG) return Object.hasOwn(pages, key) ? { kind: 'go', to: pages[key] } : null;
  if (key === 'g') return { kind: 'prefix' };
  if (key === '?') return { kind: 'help' };
  if (key === '/') return { kind: 'search' };
  if (key === 'j') return { kind: 'rows' };
  return null;
}
