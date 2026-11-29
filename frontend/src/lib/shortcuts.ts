/** Admin keyboard shortcuts (pure part). */
export const SHORTCUT_PAGES: Record<string, string> = {
  d: '/admin', k: '/admin/kyc', p: '/admin/payments', o: '/admin/orders', a: '/admin/applications', y: '/admin/recovery', w: '/admin/payouts', f: '/admin/refunds',
  c: '/admin/reconciliation', u: '/admin/users', r: '/admin/reports', t: '/admin/contracts', l: '/admin/rules', g: '/admin/audit', n: '/admin/admins',
};

export type Shortcut = { kind: 'prefix' } | { kind: 'go'; to: string } | { kind: 'help' } | { kind: 'search' } | { kind: 'rows' };

export function shortcutFor(key: string, afterG: boolean): Shortcut | null {
  if (afterG) return key in SHORTCUT_PAGES ? { kind: 'go', to: SHORTCUT_PAGES[key] } : null;
  if (key === 'g') return { kind: 'prefix' };
  if (key === '?') return { kind: 'help' };
  if (key === '/') return { kind: 'search' };
  if (key === 'j') return { kind: 'rows' };
  return null;
}
