/** Bangla by default; language and dark / light survive a reload and a login; every console has its own skin. */
import type { Page } from '@playwright/test';
import { json } from '../support/api.ts';
import { expect, test } from '../support/fixtures.ts';
import { tr, type Lang } from '../support/i18n.ts';
import { loginThroughUi } from '../support/ui.ts';

const html = (page: Page) => page.locator('html');
/** The theme button names the mode in use and opens the menu of three. */
async function chooseTheme(page: Page, lang: Lang, from: 'light' | 'dark' | 'system', to: 'light' | 'dark' | 'system') {
  await page.getByRole('button', { name: `${tr(lang, 'common.theme')}: ${tr(lang, `common.${from}`)}`, exact: true }).first().click();
  await page.getByRole('menuitemradio', { name: tr(lang, `common.${to}`), exact: true }).click();
}

test('language and theme persist', async ({ actors }) => {
  const user = await actors.user();
  const { page } = await actors.guest({ lang: null, colorScheme: 'light' });

  await page.goto('/');
  await expect(html(page)).toHaveAttribute('lang', 'bn');
  await expect(html(page)).not.toHaveClass(/dark/);

  await chooseTheme(page, 'bn', 'system', 'dark');
  await expect(html(page)).toHaveClass(/dark/);
  await page.getByRole('banner').getByRole('button', { name: 'EN', exact: true }).click(); // the footer has one too
  await expect(html(page)).toHaveAttribute('lang', 'en');

  await page.reload();
  await expect(html(page)).toHaveAttribute('lang', 'en');
  await expect(html(page)).toHaveClass(/dark/);
  await expect(page.getByRole('link', { name: tr('en', 'nav.login') }).first()).toBeVisible();

  await loginThroughUi(page, user);
  await expect(page).toHaveURL(/\/app$/);
  await expect(html(page)).toHaveClass(/dark/);
  await expect(html(page)).toHaveAttribute('lang', 'en');

  // back to Bangla and light, and that persists too
  await page.getByRole('banner').getByRole('button', { name: 'বাংলা', exact: true }).click();
  await chooseTheme(page, 'bn', 'dark', 'system'); // which is light here
  await page.reload();
  await expect(html(page)).toHaveAttribute('lang', 'bn');
  await expect(html(page)).not.toHaveClass(/dark/);
  await expect(page.getByRole('link', { name: tr('bn', 'nav.orders') }).first()).toBeVisible();
});

test('each console wears its role skin', async ({ actors }) => {
  const [student, courier, shop] = await Promise.all([actors.user(), actors.courier(), actors.shopkeeper()]);
  const admin = await actors.adminPage();
  const skin = async (page: Page, path: string, role: string) => {
    await page.goto(path);
    await expect(html(page)).toHaveAttribute('data-role', role);
    return html(page).evaluate((el) => getComputedStyle(el).getPropertyValue('--primary').trim());
  };
  const colours = [
    await skin(student.page, '/app', 'user'),
    await skin(shop.page, '/shop', 'shop'),
    await skin(courier.page, '/delivery', 'delivery'),
    await skin(admin.page, '/admin', 'admin'),
  ];
  expect(new Set(colours).size, colours.join(' | ')).toBe(4);
  // leaving a console takes the skin off again (a public page; a courier's /app goes back to the console since Phase 19)
  await skin(courier.page, '/browse', 'user');
  await json(courier.api.get('/delivery/me'));
});
