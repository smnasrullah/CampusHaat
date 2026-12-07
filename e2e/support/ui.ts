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

/**
 * The six-box code input (components/OtpInput) named by `key`. Its first box is the one-time-code field: typing or
 * pasting all six digits there fills every box, as a phone's autofill does.
 */
export const otpBoxes = (scope: Page | Locator, key: string) => scope.getByRole('group', { name: t(key), exact: true }).getByRole('textbox');
export async function fillOtp(scope: Page | Locator, key: string, code: string): Promise<void> {
  const boxes = otpBoxes(scope, key);
  await expect(boxes).toHaveCount(6);
  await expect(boxes.first()).toHaveAttribute('autocomplete', 'one-time-code');
  await boxes.first().fill(code);
}

const LOGIN: Record<string, string> = { user: '/login', delivery: '/delivery/login', shop: '/shop/login', admin: '/admin/login' };

/** Identifier and password on the account type's own sign-in page, up to the "Confirm it's you" step. */
export async function passwordStep(page: Page, who: { email: string; password: string; accountType?: string }): Promise<void> {
  await page.goto(LOGIN[who.accountType ?? 'user']);
  await field(page, 'auth.identifier').fill(who.email);
  await field(page, 'auth.password').fill(who.password);
  await page.locator('form').getByRole('button', { name: t('nav.login'), exact: true }).click();
  await expect(heading(page, t('auth.verifyLoginTitle'))).toBeVisible();
}

/** Password, then the authenticator code (it verifies itself at six digits), or a backup code when one is given. */
export async function loginThroughUi(page: Page, who: { email: string; password: string; secret: string; accountType?: string }, backupCode?: string): Promise<void> {
  await passwordStep(page, who);
  if (backupCode) {
    await button(page, 'auth.useBackupCode').click();
    await field(page, 'auth.backupCodeLabel').fill(backupCode);
    await button(page, 'auth.verify').click();
  } else {
    await fillOtp(page, 'auth.totpEnter', await totp(who.secret));
  }
}
