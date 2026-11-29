/** Small helpers for the screens several specs visit. */
import { expect, type Locator, type Page } from '@playwright/test';
import { t } from './i18n.ts';
import { totp } from './totp.ts';

export const field = (scope: Page | Locator, key: string) => scope.getByLabel(t(key), { exact: true });
export const button = (scope: Page | Locator, key: string, vars?: Record<string, string | number>) => scope.getByRole('button', { name: t(key, vars), exact: true });
export const heading = (scope: Page | Locator, text: string) => scope.getByRole('heading', { name: text, exact: true });

/** A row of an admin table (desktop layout). */
export const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

/** The order page's history, oldest first, must read exactly these statuses. */
export async function expectTimeline(page: Page, statuses: string[]): Promise<void> {
  const card = page.locator('.card').filter({ has: heading(page, t('order.timeline')) });
  await expect(card.locator('ol > li > p:first-of-type')).toHaveText(statuses.map((s) => t(`order.status.${s}`)));
}

export async function loginThroughUi(page: Page, who: { email: string; password: string; secret: string }, code?: string): Promise<void> {
  await page.goto('/login');
  await field(page, 'auth.identifier').fill(who.email);
  await field(page, 'auth.password').fill(who.password);
  await page.locator('form').getByRole('button', { name: t('nav.login'), exact: true }).click();
  await field(page, 'auth.totpEnter').fill(code ?? (await totp(who.secret)));
  await button(page, 'auth.verify').click();
}
