/**
 * A sign-up that goes wrong says why, and one left half-way can be started again. Real API, fresh PostgreSQL; only the
 * 500 and the lost connection are staged in the browser.
 * E2E_SHOTS=<folder> also saves screenshots of those states (390 / 1280 px, bn / en, light / dark).
 */
import type { Page } from '@playwright/test';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { tr, type Lang } from '../support/i18n.ts';
import { totp } from '../support/totp.ts';
import { field, heading } from '../support/ui.ts';

interface Person { name: string; email: string; phone: string; institution: string }
const person = (institution: string): Person => ({ name: `Newcomer${tag()} E2E`, email: newEmail(), phone: newPhone(), institution });

const byLabel = (page: Page, lang: Lang, key: string) => page.getByLabel(tr(lang, key), { exact: true });
const press = (page: Page, lang: Lang, key: string) => page.getByRole('button', { name: tr(lang, key), exact: true }).click();

async function fillForm(page: Page, lang: Lang, who: Person) {
  await byLabel(page, lang, 'auth.fullName').fill(who.name);
  await byLabel(page, lang, 'auth.email').fill(who.email);
  await byLabel(page, lang, 'auth.phone').fill(who.phone);
  await byLabel(page, lang, 'auth.password').fill(PASSWORD);
  await byLabel(page, lang, 'auth.batch').fill('2022');
  await byLabel(page, lang, 'auth.university').fill(who.institution);
  await page.getByRole('option', { name: who.institution }).first().click();
  await page.locator('#reg-accept_terms').check();
}

/** From the filled form to the QR step; returns the authenticator key shown there. */
async function toQrStep(page: Page, lang: Lang): Promise<string> {
  await press(page, lang, 'auth.createAccount');
  await expect(heading(page, tr(lang, 'verify.chooseMethod'))).toBeVisible();
  await press(page, lang, 'auth.continue');
  await expect(heading(page, tr(lang, 'auth.totpTitle'))).toBeVisible();
  await page.getByText(tr(lang, 'auth.totpManual')).click();
  return (await page.locator('details code').innerText()).trim();
}

async function finish(page: Page, lang: Lang, secret: string) {
  // the first box takes all six digits, as a phone's autofill gives them (ui.fillOtp, in either language)
  await page.getByRole('group', { name: tr(lang, 'auth.totpEnter'), exact: true }).getByRole('textbox').first().fill(await totp(secret));
  await expect(heading(page, tr(lang, 'auth.backupTitle'))).toBeVisible();
}

test('what is wrong is marked; an abandoned sign-up starts again and makes the account', async ({ actors }) => {
  const { page, api } = await actors.guest();
  const who = person((await api.firstInstitution()).name_en);

  await page.goto('/register');
  await press(page, 'en', 'auth.createAccount');
  await expect(field(page, 'auth.fullName')).toBeFocused();
  await expect(field(page, 'auth.fullName')).toHaveAttribute('aria-invalid', 'true');
  await expect(field(page, 'auth.university')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(tr('en', 'auth.chooseUniversity'))).toBeVisible();

  await fillForm(page, 'en', who);
  const first = await toQrStep(page, 'en'); // ... and leaves here

  await page.goto('/');
  await page.goto('/register');
  await fillForm(page, 'en', who);
  const second = await toQrStep(page, 'en');
  expect(second).not.toBe(first);
  await finish(page, 'en', second);
  await press(page, 'en', 'auth.backupDone');
  await expect(page).toHaveURL(/\/app$/); // a student account is active at once: no NID step
});

test('a server problem shows its reference; a lost connection offers to try again', async ({ actors }) => {
  actors.allow(/^http 500 \S*\/auth\/register$/, 'the server is made to fail on purpose');
  actors.allow(/^requestfailed POST \S*\/auth\/register /, 'the connection is cut on purpose');
  const { page, api } = await actors.guest();
  const who = person((await api.firstInstitution()).name_en);
  await page.goto('/register');
  await fillForm(page, 'en', who);

  await page.route('**/api/v1/auth/register', (route) => route.fulfill({ status: 500, json: { detail: { code: 'server_error', request_id: 'e2e0123456789abc' } } }));
  await press(page, 'en', 'auth.createAccount');
  await expect(page.getByText('e2e0123456789abc')).toBeInViewport();
  await expect(page.getByRole('alert').getByText(tr('en', 'errors.server_error'))).toBeInViewport();

  await page.unroute('**/api/v1/auth/register');
  await page.route('**/api/v1/auth/register', (route) => route.abort('connectionrefused'));
  await press(page, 'en', 'auth.createAccount');
  await expect(page.getByRole('alert').getByText(tr('en', 'errors.network'))).toBeInViewport();
  await page.unroute('**/api/v1/auth/register');
  await press(page, 'en', 'common.retry');
  await expect(heading(page, tr('en', 'verify.chooseMethod'))).toBeVisible();
});

test('screenshots of the sign-up states', async ({ actors }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  for (const width of [390, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const { page, api, context } = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
        const who = person((await api.firstInstitution()).name_en);
        const shot = async (name: string, fullPage = false) => {
          await page.waitForLoadState('networkidle');
          // nothing may scroll sideways on a phone
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), name).toBeLessThanOrEqual(0);
          await page.screenshot({ path: `${folder}/${name}-${width}-${lang}-${scheme}.png`, fullPage });
        };

        await page.goto('/register');
        await byLabel(page, lang, 'auth.email').fill('someone@nowhere');
        await byLabel(page, lang, 'auth.phone').fill('01212345678');
        await byLabel(page, lang, 'auth.password').fill('short');
        await press(page, lang, 'auth.createAccount');
        await expect(page.getByText(tr(lang, 'fieldErrors.invalid_phone'))).toBeVisible();
        await page.keyboard.press('Escape');
        await shot('invalid-fields', true);

        await page.goto('/register');
        await fillForm(page, lang, who);
        await page.route('**/api/v1/auth/register', (route) => route.fulfill({ status: 500, json: { detail: { code: 'server_error', request_id: 'e2e0123456789abc' } } }));
        await press(page, lang, 'auth.createAccount');
        await expect(page.getByText('e2e0123456789abc')).toBeInViewport();
        await shot('server-error');
        await page.unroute('**/api/v1/auth/register');

        await toQrStep(page, lang); // abandoned
        await page.goto('/register');
        await fillForm(page, lang, who);
        const secret = await toQrStep(page, lang);
        await shot('resumed-qr-step', true);
        await finish(page, lang, secret);
        await shot('resumed-account-made', true);
        await context.close();
      }
    }
  }
});
