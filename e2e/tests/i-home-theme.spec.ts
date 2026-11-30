/** The university picker, the home page by category, the unreachable-server states and the theme menu. */
import type { Page } from '@playwright/test';
import { json } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { button, field, heading } from '../support/ui.ts';

/** Console errors and uncaught exceptions of a page, from now on. */
function problems(page: Page): string[] {
  const found: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') found.push(m.text()); });
  page.on('pageerror', (e) => found.push(String(e)));
  return found;
}

const picker = (page: Page) => field(page, 'auth.university');
/** The picker's own rows (a <select> has options too). */
const rows = (page: Page) => page.getByRole('listbox').getByRole('option');

test('sign-up lists the universities, searching filters them, picking works', async ({ actors }) => {
  const { page } = await actors.guest();
  const errors = problems(page);
  await page.goto('/register');

  // submitting without one says so, next to the field
  await button(page, 'auth.createAccount').click();
  await expect(page.getByText(t('auth.chooseUniversity'))).toBeVisible();
  await expect(picker(page)).toHaveAttribute('aria-invalid', 'true');

  await picker(page).click();
  await expect(rows(page)).toHaveCount(30);
  await expect(page.getByRole('group', { name: t('institution.groups.public') })).toBeVisible();

  await picker(page).fill('university of dhaka');
  const dhaka = rows(page).filter({ hasText: /^University of Dhaka/ });
  await expect(dhaka).toBeVisible();
  await expect.poll(() => rows(page).count()).toBeLessThan(30);
  await picker(page).fill('zzzz-no-such');
  await expect(page.getByText(t('institution.noMatch', { q: 'zzzz-no-such' }))).toBeVisible();
  await picker(page).fill('dhaka');
  await dhaka.click();
  await expect(picker(page)).toHaveValue(/University of Dhaka/);
  await expect(page.getByText(t('auth.chooseUniversity'))).toBeHidden();
  expect(errors).toEqual([]);
});

test('an unreachable server is said in words, and Retry recovers', async ({ actors }) => {
  const { page } = await actors.guest();
  const down = (url: URL) => /\/api\/v1\/(institutions|listings)/.test(url.pathname);
  await page.route(down, (route) => route.fulfill({ status: 502, body: '' }));

  await page.goto('/');
  const home = page.getByRole('alert').filter({ hasText: t('errors.network') });
  await expect(home).toBeVisible();
  await page.unroute(down);
  await home.getByRole('button', { name: t('common.retry') }).click();
  await expect(home).toBeHidden();

  await page.route(down, (route) => route.fulfill({ status: 502, body: '' }));
  await page.goto('/register');
  await picker(page).click();
  const inPicker = page.getByRole('alert').filter({ hasText: t('errors.network') });
  await expect(inPicker).toBeVisible();
  await expect(page.getByText(t('common.noResults'))).toBeHidden();
  await page.unroute(down);
  await inPicker.getByRole('button', { name: t('common.retry') }).click();
  await expect(rows(page).first()).toBeVisible();
});

test('listings made through the UI appear under their categories; chips and URL filter them', async ({ actors }) => {
  const seller = await actors.verified('Seller');
  const { page } = seller;
  const categories = await json<{ id: string; slug: string; name_en: string }[]>(seller.api.get('/categories'));
  const name = (slug: string) => categories.find((c) => c.slug === slug)!;
  const sell = async (kind: 'book' | 'instrument', slug: string, title: string) => {
    await page.goto('/app/sell');
    await field(page, 'listing.type').selectOption(kind);
    await field(page, 'listing.category').selectOption(name(slug).id);
    await field(page, 'listing.title').fill(title);
    await page.getByLabel(`${t('listing.price')} (৳)`).fill('350');
    await button(page, 'listing.create').click();
    await expect(heading(page, title)).toBeVisible();
  };
  const book = `Gray's Anatomy ${tag()}`, tool = `Casio fx-991 ${tag()}`;
  await sell('book', 'medical-books', book);
  await sell('instrument', 'calculators', tool);

  const guest = await actors.guest();
  const home = guest.page;
  const errors = problems(home);
  await home.goto('/');
  const section = (slug: string) => home.getByRole('region', { name: name(slug).name_en, exact: true });
  const chip = (label: string) => home.getByRole('group', { name: t('home.categories') }).getByRole('button', { name: label, exact: true });
  await expect(section('medical-books').getByRole('link', { name: book })).toBeVisible();
  await expect(section('calculators').getByRole('link', { name: tool })).toBeVisible();
  await expect(section('calculators').getByRole('link', { name: book })).toHaveCount(0);

  await chip(name('medical-books').name_en).click();
  await expect(home).toHaveURL(/\?cat=medical-books/);
  await expect(section('calculators')).toBeHidden();
  await expect(section('medical-books')).toBeVisible();
  await home.reload(); // the link is shareable
  await expect(chip(name('medical-books').name_en)).toHaveAttribute('aria-pressed', 'true');
  await expect(section('calculators')).toBeHidden();

  await chip(name('instruments').name_en).click();
  await expect(home).toHaveURL(/\?cat=instruments/);
  await expect(section('calculators')).toBeVisible();
  await expect(section('medical-books')).toBeHidden();

  await chip(t('common.all')).click();
  await expect(home).not.toHaveURL(/cat=/);
  await home.getByRole('group', { name: t('listing.filters') }).getByRole('button', { name: t('listing.new'), exact: true }).click();
  await expect(home).toHaveURL(/new_or_used=new/);
  await expect(home.getByRole('link', { name: book })).toHaveCount(0); // both were listed as used
  await home.goto('/');

  await section('medical-books').getByRole('link', { name: new RegExp(t('home.seeAllShort')) }).click();
  await expect(home).toHaveURL(new RegExp(`/browse\\?category_id=${name('medical-books').id}`));
  await expect(home.getByRole('link', { name: book })).toBeVisible();
  await expect(home.getByRole('link', { name: tool })).toHaveCount(0);
  expect(errors).toEqual([]);
});

const html = (page: Page) => page.locator('html');
const themeButton = (page: Page) => page.getByRole('button', { name: new RegExp(`^${t('common.theme')}:`) });
const choice = (page: Page, mode: 'light' | 'dark' | 'system') => page.getByRole('menuitemradio', { name: t(`common.${mode}`), exact: true });

/** The menu is next to its button and wholly on the screen. */
async function expectAnchored(page: Page, side: 'below' | 'above') {
  const menu = (await page.getByRole('menu').boundingBox())!, at = (await themeButton(page).last().boundingBox())!, view = page.viewportSize()!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(view.width);
  expect(menu.y).toBeGreaterThanOrEqual(0);
  expect(menu.y + menu.height).toBeLessThanOrEqual(view.height);
  const gap = side === 'below' ? menu.y - (at.y + at.height) : at.y - (menu.y + menu.height);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(12);
  expect(menu.x).toBeLessThanOrEqual(at.x + at.width);
  expect(menu.x + menu.width).toBeGreaterThanOrEqual(at.x);
}

test('theme menu: three choices at the button, applied and remembered, by mouse and keyboard', async ({ actors }) => {
  const { page } = await actors.guest({ colorScheme: 'light', viewport: { width: 1280, height: 800 } });
  const errors = problems(page);
  await page.goto('/');
  const open = themeButton(page).first();
  await open.click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(3);
  await expect(choice(page, 'system')).toHaveAttribute('aria-checked', 'true');
  await expectAnchored(page, 'below');

  for (const mode of ['dark', 'light', 'system'] as const) {
    if (!(await page.getByRole('menu').isVisible())) await open.click();
    await choice(page, mode).click();
    await expect(page.getByRole('menu')).toBeHidden();
    await expect(open).toBeFocused();
    await expect(html(page)).toHaveClass(mode === 'dark' ? /dark/ : /^(?!.*\bdark\b).*$/);
    expect(await page.evaluate(() => localStorage.getItem('ch-theme'))).toBe(mode);
    await page.reload();
    await expect(open).toHaveAccessibleName(`${t('common.theme')}: ${t(`common.${mode}`)}`);
    await expect(html(page)).toHaveClass(mode === 'dark' ? /dark/ : /^(?!.*\bdark\b).*$/);
  }
  // "system" follows the device without a reload
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).not.toHaveClass(/dark/);

  await open.focus();
  await page.keyboard.press('Enter');
  await expect(choice(page, 'system')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(choice(page, 'light')).toBeFocused();
  await page.keyboard.press('End');
  await expect(choice(page, 'system')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(choice(page, 'dark')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(html(page)).toHaveClass(/dark/);
  await expect(open).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await page.locator('h1').click(); // outside
  await expect(page.getByRole('menu')).toBeHidden();
  expect(errors).toEqual([]);
});

test('theme menu on a 360 px phone: inside the menu sheet, and above a button at the bottom', async ({ actors }) => {
  const user = await actors.user('Phone', { viewport: { width: 360, height: 640 } });
  const { page } = user;
  await page.goto('/register');
  await themeButton(page).click();
  await expectAnchored(page, 'below');
  await page.keyboard.press('Escape');

  // signed in on a phone the button is inside the menu dialog
  await page.goto('/app');
  // the menu's signed-in items arrive with the session: open it once the console is there
  await expect(page.getByRole('heading', { level: 1, name: t('user.hello', { name: user.fullName.split(' ')[0] }) })).toBeVisible();
  await page.getByRole('button', { name: t('nav.menu'), exact: true }).click();
  const sheet = page.getByRole('dialog');
  await themeButton(page).last().scrollIntoViewIfNeeded();
  await themeButton(page).last().click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(sheet).toBeVisible(); // Esc closed the menu only
  await themeButton(page).last().click();
  await choice(page, 'dark').click();
  await expect(html(page)).toHaveClass(/dark/);
  // and it is saved to the account
  await user.api.login(user);
  await expect.poll(async () => (await json(user.api.get('/me'))).profile.theme).toBe('dark');

  // no room below: the menu opens above the button
  await page.goto('/register');
  await themeButton(page).evaluate((el) => {
    Object.assign((el as HTMLElement).style, { position: 'fixed', bottom: '8px', right: '8px', zIndex: '60' });
    let p = el.parentElement;
    while (p) { p.style.transform = 'none'; p.style.animation = 'none'; p = p.parentElement; }
  });
  await themeButton(page).click();
  await expectAnchored(page, 'above');
});
