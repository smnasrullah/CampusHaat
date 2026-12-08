/** Every account type's menu comes from one config object; the shell only draws it. */
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import bn from '@/i18n/bn.json';
import { HOME, type AccountType } from '@/store/auth';
import { allItems, itemFor, navConfig, primaryItems } from './navConfig';
import { SETTINGS_TABS } from '@/pages/settings/tabs';

const TYPES: AccountType[] = ['user', 'delivery', 'shop', 'admin'];
const has = (dict: unknown, key: string) => key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), dict) !== undefined;

describe('navConfig', () => {
  it.each(TYPES)('%s: starts at its home, every page once, every label in both languages', (type) => {
    const c = navConfig[type];
    expect(c.home).toBe(HOME[type]);
    const paths = allItems(c).map((i) => i.to);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain(c.home);
    for (const key of [c.title, ...allItems(c).map((i) => i.label), ...c.groups.flatMap((g) => (g.title ? [g.title] : [])), ...c.actions.map((a) => a.label)]) {
      expect(has(en, key), `en ${key}`).toBe(true);
      expect(has(bn, key), `bn ${key}`).toBe(true);
    }
  });

  it.each(TYPES)('%s: primary links (top bar) and the phone bar are pages of the menu, a few of each', (type) => {
    const c = navConfig[type];
    const paths = new Set(allItems(c).map((i) => i.to));
    const primary = primaryItems(c);
    expect(primary.length).toBe(c.primary.length);
    expect(primary.length).toBeGreaterThan(0);
    expect(primary.length).toBeLessThanOrEqual(4);
    primary.forEach((i) => expect(paths.has(i.to)).toBe(true));
    expect(allItems(c).filter((i) => i.bar).length).toBeLessThanOrEqual(4);
  });

  it.each(TYPES)('%s: messages, notifications and settings are reachable from the menu', (type) => {
    const paths = allItems(navConfig[type]).map((i) => i.to);
    expect(paths).toEqual(expect.arrayContaining(['/app/messages', '/app/notifications', ...SETTINGS_TABS.map((s) => `/app/settings/${s.slug}`)]));
  });

  it('only the pages of an account type: no console page leaks into another', () => {
    expect(allItems(navConfig.user).some((i) => /^\/(admin|shop|delivery)\b/.test(i.to))).toBe(false);
    expect(allItems(navConfig.delivery).some((i) => /^\/(admin|shop)\b/.test(i.to))).toBe(false);
    expect(allItems(navConfig.shop).some((i) => /^\/(admin|delivery)\b/.test(i.to))).toBe(false);
    expect(allItems(navConfig.admin).some((i) => /^\/(shop|delivery)\b/.test(i.to))).toBe(false);
  });

  it('finds the page a deeper path belongs to (the longest match)', () => {
    expect(itemFor(navConfig.user, '/app/orders/123')?.to).toBe('/app/orders');
    expect(itemFor(navConfig.user, '/app')?.to).toBe('/app');
    expect(itemFor(navConfig.admin, '/admin/kyc')?.to).toBe('/admin/kyc');
    expect(itemFor(navConfig.delivery, '/nowhere')).toBeUndefined();
  });
});

describe('the delivery menu (Phase 23-2)', () => {
  const c = navConfig.delivery;
  const group = (id: string) => c.groups.find((g) => g.id === id)?.items.map((i) => i.to);

  it('top bar: Requests, My jobs, Earnings, Rules; phone bar: Home, Requests, My jobs, Earnings', () => {
    expect(primaryItems(c).map((i) => i.to)).toEqual(['/delivery/requests', '/delivery/jobs', '/delivery/earnings', '/delivery/rules']);
    expect(allItems(c).filter((i) => i.bar).map((i) => i.to)).toEqual(['/delivery', '/delivery/requests', '/delivery/jobs', '/delivery/earnings']);
  });

  it('groups a courier\'s day: work, money, profile, verification, help', () => {
    expect(group('work')).toEqual(['/delivery/requests', '/delivery/offers', '/delivery/jobs', '/delivery/history']);
    expect(group('money')).toEqual(['/delivery/earnings', '/delivery/earnings/pending', '/delivery/earnings/paid']);
    expect(group('profile')).toEqual(['/delivery/profile', '/delivery/availability']);
    expect(group('verification')).toEqual(['/delivery/status', '/delivery/rules']);
    expect(group('help')).toEqual(expect.arrayContaining(['/delivery/help', '/terms', '/privacy', '#report', '#feedback']));
  });
});

describe('the student / teacher menu (Phase 23-1)', () => {
  const c = navConfig.user;
  const group = (id: string) => c.groups.find((g) => g.id === id)?.items.map((i) => i.to);

  it('top bar: Browse, Jobs, Sell, My orders, in that order', () => {
    expect(primaryItems(c).map((i) => i.to)).toEqual(['/browse', '/jobs', '/app/sell', '/app/orders']);
  });

  it('groups what a person does: buying, selling, jobs, help', () => {
    expect(group('buy')).toEqual(expect.arrayContaining(['/browse', '/app/cart', '/app/wishlist', '/app/orders']));
    expect(group('sell')).toEqual(['/app/listings', '/app/sell', '/app/sales', '/app/wallet']);
    expect(group('jobs')).toEqual(expect.arrayContaining(['/jobs', '/app/posts/new', '/app/posts', '/app/contracts']));
    expect(group('help')).toEqual(expect.arrayContaining(['/terms', '/privacy', '#report', '#feedback']));
  });

  it('lights up the deepest page: posting a job is not "My posts"', () => {
    expect(itemFor(c, '/app/posts/new')?.to).toBe('/app/posts/new');
    expect(itemFor(c, '/app/listings/abc/edit')?.to).toBe('/app/listings');
  });
});
