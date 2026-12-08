/**
 * The sweep: what a careful person finds by opening every screen with the dev tools open, done by code.
 * `probe(page)` looks at the rendered page; the console / network side is support/guard.ts.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { ROOT } from './env.ts';

const AXE = path.join(ROOT, 'frontend', 'node_modules', 'axe-core', 'axe.min.js');

/** Every path the app defines (`:id` = one segment). Keep in step with frontend/src/App.tsx; the sweep fails on a link that matches none. */
export const KNOWN_PATHS: RegExp[] = [
  '/', '/how-it-works', '/credits', '/browse', '/listing/:id', '/universities', '/jobs', '/jobs/:id', '/terms', '/privacy', '/help', '/community', '/refunds',
  '/join', '/login', '/register', '/delivery/login', '/delivery/register', '/shop/login', '/shop/register', '/admin/login',
  '/forgot', '/claim-email', '/recover', '/recover/verify', '/recover/complete', '/recover/cancel', '/change-password',
  '/delivery/onboarding', '/shop/onboarding',
  '/app', '/app/orders', '/app/orders/:id', '/app/orders/:id/pay/:method', '/app/sales', '/app/sales/:id', '/app/reviews', '/app/proposals', '/app/listings', '/app/listings/:id/edit', '/app/cart', '/app/wishlist', '/app/sell', '/app/posts', '/app/posts/new',
  '/app/contracts', '/app/contracts/:id', '/app/messages', '/app/notifications', '/app/notifications/gone', '/app/profile', '/app/settings', '/app/settings/profile', '/app/settings/security', '/app/settings/sessions', '/app/settings/notifications', '/app/settings/privacy', '/app/settings/appearance', '/app/wallet',
  '/app/kyc', '/app/apply-delivery', '/app/apply-shop',
  '/delivery', '/delivery/requests', '/delivery/offers', '/delivery/jobs', '/delivery/jobs/:id', '/delivery/history', '/delivery/earnings', '/delivery/earnings/pending', '/delivery/earnings/paid',
  '/delivery/rules', '/delivery/profile', '/delivery/availability', '/delivery/status', '/delivery/help',
  '/shop', '/shop/orders', '/shop/orders/:id', '/shop/listings', '/shop/listings/:id/edit', '/shop/sell',
  '/shop/orders/incoming', '/shop/orders/preparing', '/shop/orders/ready', '/shop/orders/delivery', '/shop/orders/history', '/shop/inventory', '/shop/inventory/low', '/shop/import', '/shop/categories', '/shop/insights', '/shop/insights/items', '/shop/insights/customers', '/shop/profile', '/shop/status', '/shop/help', '/shop/inventory/:id', '/store/:slug',
  '/admin', '/admin/kyc', '/admin/recovery', '/admin/email-claims', '/admin/applications', '/admin/payments', '/admin/payouts', '/admin/refunds',
  '/admin/reconciliation', '/admin/orders', '/admin/users', '/admin/reports', '/admin/support', '/admin/contracts', '/admin/rules', '/admin/audit', '/admin/admins',
].map((p) => new RegExp(`^${p.replace(/:\w+/g, '[^/]+')}/?$`));

/** Pages to open without any id, per kind of visitor. */
export const PAGES: Record<'guest' | 'user' | 'delivery' | 'shop' | 'admin', string[]> = {
  guest: ['/', '/browse', '/universities', '/jobs', '/terms', '/privacy', '/help', '/community', '/refunds', '/join', '/login', '/register', '/delivery/login', '/delivery/register', '/shop/login', '/shop/register', '/admin/login', '/forgot', '/claim-email', '/recover', '/recover/verify', '/recover/complete', '/recover/cancel'],
  user: ['/', '/browse', '/jobs', '/app', '/app/orders', '/app/sales', '/app/reviews', '/app/proposals', '/app/listings', '/app/cart', '/app/wishlist', '/app/sell', '/app/posts', '/app/posts/new', '/app/contracts', '/app/messages', '/app/notifications', '/app/settings/profile', '/app/settings/security', '/app/settings/sessions', '/app/settings/notifications', '/app/settings/privacy', '/app/settings/appearance', '/app/wallet', '/change-password'],
  delivery: ['/delivery', '/delivery/requests', '/delivery/offers', '/delivery/jobs', '/delivery/history', '/delivery/earnings', '/delivery/earnings/pending', '/delivery/earnings/paid', '/delivery/rules', '/delivery/profile', '/delivery/availability', '/delivery/status', '/delivery/help', '/app/messages', '/app/notifications', '/app/wallet', '/app/settings/profile', '/app/settings/security', '/app/settings/sessions', '/app/settings/notifications', '/app/settings/privacy', '/app/settings/appearance'],
  shop: ['/shop', '/shop/orders', '/shop/listings', '/shop/sell', '/shop/orders/incoming', '/shop/orders/preparing', '/shop/orders/ready', '/shop/orders/delivery', '/shop/orders/history', '/shop/inventory', '/shop/inventory/low', '/shop/import', '/shop/categories', '/shop/insights', '/shop/insights/items', '/shop/insights/customers', '/shop/profile', '/shop/status', '/shop/help', '/app/messages', '/app/notifications', '/app/wallet', '/app/settings/profile', '/app/settings/security', '/app/settings/sessions', '/app/settings/notifications', '/app/settings/privacy', '/app/settings/appearance'],
  admin: ['/admin', '/admin/kyc', '/admin/recovery', '/admin/email-claims', '/admin/applications', '/admin/payments', '/admin/payouts', '/admin/refunds', '/admin/reconciliation', '/admin/orders', '/admin/users', '/admin/reports', '/admin/support', '/admin/contracts', '/admin/rules', '/admin/audit', '/admin/admins', '/app/messages', '/app/notifications', '/app/settings/profile', '/app/settings/security', '/app/settings/sessions', '/app/settings/notifications', '/app/settings/privacy', '/app/settings/appearance'],
};

const namespaces = (): string[] => ['en', 'audit.en', 'policies.en', 'courier.en', 'shop.en', 'later.en'].flatMap((f) => Object.keys(JSON.parse(readFileSync(path.join(ROOT, 'frontend', 'src', 'i18n', `${f}.json`), 'utf-8'))));

export interface Finding { where: string; what: string }

/** Everything wrong with the page as rendered right now. Empty = clean. `where` names the path, language, scheme and width. */
export async function probe(page: Page, where: string): Promise<Finding[]> {
  const known = KNOWN_PATHS.map((r) => r.source);
  const auditCodes = new URL(page.url()).pathname.startsWith('/admin/audit');
  const raw = await page.evaluate(({ ns, known, auditCodes }) => {
    const out: string[] = [];
    const shown = (el: Element | null): boolean => {
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === 'none' || s.visibility === 'hidden' || e.getAttribute('aria-hidden') === 'true' || (e as HTMLElement).hidden) return false;
      }
      return !!el && el.getClientRects().length > 0;
    };
    // 1. sideways scroll
    const over = document.documentElement.scrollWidth - window.innerWidth;
    if (over > 1) {
      // name the culprits: the widest elements that stick out past the right edge (and are not inside a box that scrolls on purpose)
      const wide = [...document.body.querySelectorAll('*')].filter((e) => {
        const r = e.getBoundingClientRect();
        if (r.right <= window.innerWidth + 1 || r.width === 0) return false;
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return false;
        return true;
      }).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${(e.className || '').toString().split(' ').slice(0, 4).join('.')} "${(e.textContent || '').trim().slice(0, 30)}" right=${Math.round(e.getBoundingClientRect().right)}`);
      out.push(`layout: sideways scroll of ${over}px by ${wide.join(' | ') || 'unknown'}`);
    }

    // 2. text that is a raw i18n key, an unfilled placeholder or a JavaScript leftover
    const keyShape = new RegExp(`^(${ns.join('|')})(\\.[A-Za-z0-9_]+)+$`);
    const leftover = /(^|\s)(undefined|NaN|null|Invalid Date|\[object Object\])(\s|$)|\{\{\w+\}\}/;
    const check = (text: string, label: string) => {
      const s = text.trim();
      if (!s) return;
      if (keyShape.test(s)) out.push(`untranslated: ${label} "${s}"`);
      else if (leftover.test(s)) out.push(`leftover: ${label} "${s.slice(0, 80)}"`);
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName) || !shown(el)) continue;
      check(n.textContent ?? '', 'text');
    }
    for (const el of document.querySelectorAll('[placeholder],[aria-label],[title],img[alt]')) {
      if (!shown(el)) continue;
      for (const a of ['placeholder', 'aria-label', 'title', 'alt']) {
        if (a === 'title' && auditCodes) continue; // the audit log shows each action's code (auth.login ...) as the tooltip of its label
        const v = el.getAttribute(a);
        if (v) check(v, a);
      }
    }

    // 3. links that lead nowhere, pictures that did not load, controls with no name
    const patterns = known.map((s) => new RegExp(s));
    for (const a of document.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') ?? '';
      if (/^(mailto:|tel:|#|javascript:)/.test(href)) { if (href.startsWith('javascript:')) out.push(`link: javascript: href`); continue; }
      let u: URL;
      try { u = new URL(href, location.href); } catch { out.push(`link: unreadable href "${href}"`); continue; }
      if (u.origin !== location.origin) continue;
      if (/^\/(api|assets|storage|sitemap|robots)/.test(u.pathname) || /\.\w{2,5}$/.test(u.pathname)) continue;
      if (!patterns.some((r) => r.test(u.pathname))) out.push(`link: dead link ${u.pathname}`);
    }
    for (const img of document.images) {
      if (shown(img) && img.complete && img.naturalWidth === 0 && img.currentSrc) out.push(`image: did not load ${img.currentSrc.slice(0, 100)}`);
    }
    for (const el of document.querySelectorAll('button, a[href], [role=button], [role=link], input:not([type=hidden]), select, textarea')) {
      if (!shown(el)) continue;
      const labelled = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim()
        || el.getAttribute('aria-labelledby')
        || (el as HTMLInputElement).labels?.length
        || ((el as HTMLInputElement).type === 'submit' && (el as HTMLInputElement).value)
        || el.querySelector('img[alt]:not([alt=""])');
      if (!labelled) out.push(`a11y: ${el.tagName.toLowerCase()} without a name (${(el.className || '').toString().slice(0, 50)})`);
    }
    return [...new Set(out)];
  }, { ns: namespaces(), known, auditCodes });
  return raw.map((what) => ({ where, what }));
}

/** axe-core's serious and critical violations (colour contrast, names, roles ...), each with the first element it found. */
export async function axeFindings(page: Page, where: string): Promise<Finding[]> {
  await page.addScriptTag({ path: AXE });
  const found = await page.evaluate(async () => {
    // @ts-expect-error injected above
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return (r.violations as { id: string; impact: string; nodes: { target: string[] }[] }[])
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `axe ${v.impact} ${v.id} x${v.nodes.length}, e.g. ${v.nodes[0]?.target.join(' ').slice(0, 90)}`);
  });
  return found.map((what) => ({ where, what }));
}

/** Go to `path`, wait until the page has settled, and probe it. A redirect away from `path` is a finding (unless `redirect` says where it should end). */
export async function visit(page: Page, path: string, where: string, redirect?: string): Promise<Finding[]> {
  await page.goto(path);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  const now = new URL(page.url()).pathname;
  const expected = redirect ?? path.split('?')[0];
  const found: Finding[] = [];
  if (now.replace(/\/$/, '') !== expected.replace(/\/$/, '') && !(expected === '/' && now === '/')) found.push({ where, what: `redirect: asked for ${path}, ended on ${now}` });
  return [...found, ...(await probe(page, `${where} ${path}`)), ...(await axeFindings(page, `${where} ${path}`))];
}
