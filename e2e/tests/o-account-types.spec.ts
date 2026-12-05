/**
 * One account per type (Phase 19-1): the same Gmail and phone open a student account AND a delivery account, each with
 * its own sign-in page; one browser holds one signed-in account and says which one it signed out.
 */
import { json, refused } from '../support/api.ts';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { totp } from '../support/totp.ts';
import { button, field, fillOtp, heading, loginThroughUi } from '../support/ui.ts';

test('the Join page leads each type to its own sign-up and sign-in', async ({ actors }) => {
  const { page } = await actors.guest();
  await page.goto('/join');
  await expect(heading(page, t('join.title'))).toBeVisible();
  for (const [key, path] of [['join.user.cta', '/register'], ['join.delivery.cta', '/delivery/register'], ['join.shop.cta', '/shop/register']] as const) {
    await expect(page.getByRole('link', { name: t(key), exact: true })).toHaveAttribute('href', path);
  }
  await page.getByRole('link', { name: t('join.delivery.cta'), exact: true }).click();
  await expect(heading(page, t('join.delivery.registerTitle'))).toBeVisible();
  await expect(field(page, 'auth.university')).toHaveCount(0);
  await page.goto('/delivery/login');
  await expect(page.getByRole('link', { name: t('join.user.loginHere'), exact: true })).toHaveAttribute('href', '/login');
  await expect(page.getByRole('link', { name: t('join.shop.loginHere'), exact: true })).toHaveAttribute('href', '/shop/login');
});

test('the same Gmail and phone open a student and a delivery account, each with its own sign-in', async ({ actors }) => {
  const email = newEmail();
  const phone = newPhone();
  const first = await actors.guest();
  const student = await first.api.register(`Twin${tag()} E2E`, email, phone);

  // the delivery sign-up through the UI with the very same address and number
  const { page, api } = await actors.guest();
  await page.goto('/delivery/register');
  await field(page, 'auth.fullName').fill(`Rider${tag()} E2E`);
  await field(page, 'auth.email').fill(email);
  await field(page, 'auth.phone').fill(phone);
  await field(page, 'auth.password').fill('An0ther-Courier-Pass');
  await field(page, 'delivery.baseArea').selectOption({ label: 'Dhaka' });
  await field(page, 'delivery.address').fill(`House ${tag()}, Road 2, Mirpur`);
  await page.getByRole('checkbox', { name: t('auth.terms') }).check();
  await button(page, 'auth.createAccount').click();
  await button(page, 'auth.continue').click();
  await page.getByText(t('auth.totpManual')).click();
  const secret = (await page.locator('details code').innerText()).trim();
  await fillOtp(page, 'auth.totpEnter', await totp(secret));
  await button(page, 'auth.backupDone').click();
  await expect(page).toHaveURL(/\/delivery\/onboarding$/);

  // each password opens only its own account; the answers never tell that the other one exists
  const wrong = await api.post('/auth/login', { identifier: email, password: 'An0ther-Courier-Pass', account_type: 'user' });
  const nobody = await api.post('/auth/login', { identifier: newEmail(), password: 'An0ther-Courier-Pass', account_type: 'user' });
  expect([wrong.status(), await wrong.json()]).toEqual([nobody.status(), await nobody.json()]);
  await json(api.post('/auth/login', { identifier: email, password: PASSWORD, account_type: 'user' }));
  await refused(api.post('/auth/login', { identifier: email, password: PASSWORD, account_type: 'delivery' }), 401, 'invalid_credentials');

  // the student account is unchanged and signs in on its own page
  await loginThroughUi(first.page, student);
  await expect(first.page).toHaveURL(/\/app$/);
});

test('one browser, one signed-in account: signing in to another type says which one was signed out', async ({ actors }) => {
  const email = newEmail();
  const phone = newPhone();
  const g = await actors.guest();
  const courier = await g.api.register(`Solo${tag()} E2E`, email, phone, 'delivery');
  const student = await g.api.register(`Solo${tag()} E2E`, email, phone);
  // the API client signed the context in as the student last; now the courier signs in through the UI
  await loginThroughUi(g.page, courier);
  await expect(g.page.getByText(t('join.signedOutOther', { type: t('role.user') }))).toBeVisible();
  await expect(g.page).toHaveURL(/\/delivery\/onboarding$/);
  g.api.token = '';
  await g.api.login(student);
  expect((await json(g.api.get('/me'))).account_type).toBe('user');
});
