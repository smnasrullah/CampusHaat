/**
 * One account per type (Phase 19-1): the same Gmail and phone open a student account AND a delivery account, each with
 * its own sign-in page; one browser holds one signed-in account and says which one it signed out.
 */
import { json, refused, type Account } from '../support/api.ts';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t, type Lang } from '../support/i18n.ts';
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
  // the visible toast is the <span>; the same words are also read out by the sr-only live region (a <p>)
  await expect(g.page.locator('span', { hasText: t('join.signedOutOther', { type: t('role.user') }) })).toBeVisible();
  await expect(g.page).toHaveURL(/\/delivery\/onboarding$/);
  g.api.token = '';
  await g.api.login(student);
  expect((await json(g.api.get('/me'))).account_type).toBe('user');
});

test('screenshots of the account-type screens, no console errors, nothing scrolls sideways', async ({ actors, admin }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(20 * 60_000);
  // the people the signed-in screens need, made once
  const applicant = await actors.applicant('delivery', 'Shot');
  const shopApplicant = await actors.applicant('shop', 'ShotShop');
  const courier = await actors.courier('ShotRider');
  const student = await actors.user('ShotStudent');
  void admin;
  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const errors: string[] = [];
        const open = async (who?: Account) => {
          const g = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
          g.page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} @ ${g.page.url()}`); });
          g.page.on('pageerror', (e) => errors.push(String(e)));
          if (who) await g.api.login(who);
          return g.page;
        };
        const shot = async (page: Awaited<ReturnType<typeof open>>, name: string, path: string, fullPage = true) => {
          await page.goto(path);
          await page.waitForLoadState('networkidle');
          await expect(page.locator('main h1').first()).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} ${width}`).toBeLessThanOrEqual(0);
          await page.screenshot({ path: `${folder}/${name}-${width}-${lang}-${scheme}.png`, fullPage });
        };
        const guest = await open();
        for (const [name, path] of [
          ['join', '/join'], ['register-user', '/register'], ['register-delivery', '/delivery/register'], ['register-shop', '/shop/register'],
          ['login-user', '/login'], ['login-delivery', '/delivery/login'], ['login-shop', '/shop/login'], ['login-admin', '/admin/login'],
        ] as const) await shot(guest, name, path);
        await shot(await open(applicant), 'onboarding-delivery', '/delivery/onboarding');
        await shot(await open(shopApplicant), 'onboarding-shop', '/shop/onboarding');
        await shot(await open(student), 'header-badge-user', '/app', false);
        await shot(await open(courier), 'console-badge-delivery', '/delivery', false);
        await shot(await open(admin.account), 'admin-applications', '/admin/applications');
        expect(errors, `${width} ${lang} ${scheme}`).toEqual([]);
      }
    }
  }
});
