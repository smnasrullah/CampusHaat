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
