/**
 * A student / teacher signs up (details -> method -> authenticator -> backup codes) and is active at once, no NID.
 * A delivery man signs up on his own page, sends the NID from the onboarding screen; the admin approves the NID, then
 * the account, and the console opens. A rejected NID closes the account until an admin re-opens it.
 */
import type { Page } from '@playwright/test';
import { json, refused, type AccountType } from '../support/api.ts';
import { newEmail, newNid, newPhone, PASSWORD, pngFile, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { totp } from '../support/totp.ts';
import { button, field, fillOtp, heading, loginThroughUi, row } from '../support/ui.ts';

async function signUpThroughUi(page: Page, fullName: string, institution: string | null) {
  const email = newEmail();
  const phone = newPhone();
  await page.goto(institution ? '/register' : '/delivery/register');
  await field(page, 'auth.fullName').fill(fullName);
  await field(page, 'auth.email').fill(email);
  await field(page, 'auth.phone').fill(phone);
  await field(page, 'auth.password').fill(PASSWORD);
  if (institution) {
    await field(page, 'auth.university').fill(institution);
    await page.getByRole('option', { name: institution }).first().click();
  } else {
    await field(page, 'delivery.baseArea').selectOption({ label: 'Dhaka' });
    await field(page, 'delivery.address').fill(`House ${tag()}, Road 2, Mirpur`);
  }
  await page.getByRole('checkbox', { name: t('auth.terms') }).check();
  await button(page, 'auth.createAccount').click();

  // step 2: with only the authenticator switched on it is already chosen, but the step is still shown
  await expect(heading(page, t('verify.chooseMethod'))).toBeVisible();
  await expect(page.getByRole('radio', { name: t('verify.methods.totp.title') })).toBeChecked();
  await button(page, 'auth.continue').click();

  // step 3: scan (here: read the key), type the code; it verifies itself at six digits
  await expect(heading(page, t('auth.totpTitle'))).toBeVisible();
  await page.getByText(t('auth.totpManual')).click();
  const secret = (await page.locator('details code').innerText()).trim();
  await fillOtp(page, 'auth.totpEnter', await totp(secret));

  await expect(heading(page, t('auth.backupTitle'))).toBeVisible();
  const codes = page.locator('ul.font-mono > li');
  await expect(codes).toHaveCount(8);
  const backupCodes = await codes.allInnerTexts();
  await button(page, 'auth.backupDone').click();
  await expect(page).toHaveURL(institution ? /\/app$/ : /\/delivery\/onboarding$/);
  return { email, phone, secret, password: PASSWORD, backupCodes, accountType: (institution ? 'user' : 'delivery') as AccountType };
}

async function sendNid(page: Page, name: string) {
  await field(page, 'kyc.nid').fill(newNid());
  await field(page, 'kyc.nameOnNid').fill(name);
  await field(page, 'kyc.dob').fill('2001-05-17');
  await field(page, 'kyc.front').setInputFiles(pngFile('front.png'));
  await field(page, 'kyc.back').setInputFiles(pngFile('back.png'));
  await button(page, 'kyc.send').click();
  await expect(page.getByText(t('onboarding.nidWaiting'))).toBeVisible();
}

/** The NID queue is a split view: the queue beside the review of the person picked. */
const queueItem = (page: Page, name: string) => page.getByRole('list', { name: t('admin.kycQueue') }).getByRole('button', { name: new RegExp(name) });
async function openSubmission(page: Page, name: string) {
  await page.goto('/admin/kyc');
  await queueItem(page, name).first().click();
  const review = page.locator('[data-kyc-review]');
  await expect(review.getByText(name).first()).toBeVisible();
  // the NID photos reach the admin through an authenticated request, never a public URL
  await expect(review.getByRole('img', { name: t('kyc.front') })).toHaveAttribute('src', /^blob:/);
  return review;
}

test('a student signs up and is active at once; a backup code logs in', async ({ actors }) => {
  const { page, api } = await actors.guest();
  const institution = (await api.firstInstitution()).name_en;
  const account = await signUpThroughUi(page, `Student${tag()} E2E`, institution);
  // no NID step and no banner asking for one
  await expect(page.getByText(t('kyc.banner'))).toHaveCount(0);
  await api.login(account);
  expect((await json(api.get('/me'))).status).toBe('active');
  await refused(api.get('/kyc/status'), 403, 'kyc_not_required');

  // another device: password + a backup code instead of the authenticator; the code works once
  const other = await actors.guest();
  await loginThroughUi(other.page, account, account.backupCodes[0]);
  await expect(other.page).toHaveURL(/\/app$/);
  const again = await json(other.api.post('/auth/login', { identifier: account.email, password: PASSWORD }));
  await refused(other.api.post('/auth/login/verify', { mfa_token: again.mfa_token, method: 'backup_code', code: account.backupCodes[0] }), 401, 'invalid_code');
});

test('a delivery man: NID, then the admin approves the NID and the account, then the console opens', async ({ actors }) => {
  const { page } = await actors.guest();
  const name = `Rider${tag()} E2E`;
  const account = await signUpThroughUi(page, name, null);
  await expect(heading(page, t('onboarding.delivery.title'))).toBeVisible();
  await sendNid(page, name);

  const admin = await actors.adminPage();
  const dialog = await openSubmission(admin.page, name);
  await button(dialog, 'common.approve').click();
  await expect(queueItem(admin.page, name)).toHaveCount(0);
  await admin.page.goto('/admin/applications');
  await row(admin.page, name).getByRole('button', { name: t('common.approve'), exact: true }).click();
  await expect(row(admin.page, name)).toHaveCount(0);

  // the next sign-in lands in the console
  const other = await actors.guest();
  await loginThroughUi(other.page, account);
  await expect(other.page).toHaveURL(/\/delivery$/);
});

test('a delivery man rejected: the account closes until an admin re-opens it', async ({ actors }) => {
  const { page } = await actors.guest();
  const name = `Rejected${tag()} E2E`;
  const account = await signUpThroughUi(page, name, null);
  await sendNid(page, name);

  const admin = await actors.adminPage();
  const dialog = await openSubmission(admin.page, name);
  await field(dialog, 'admin.rejectReason').fill('The photo is unreadable');
  await button(dialog, 'common.reject').click();
  await expect(queueItem(admin.page, name)).toHaveCount(0);

  // signed out everywhere, and a new login says why
  await page.reload();
  await expect(page).toHaveURL(/\/delivery\/login/);
  await field(page, 'auth.identifier').fill(account.email);
  await field(page, 'auth.password').fill(PASSWORD);
  await page.locator('form').getByRole('button', { name: t('nav.login'), exact: true }).click();
  await expect(page.getByRole('alert').getByText(t('errors.account_closed'))).toBeVisible();

  await admin.page.goto('/admin/users');
  await admin.page.getByRole('searchbox', { name: t('admin.searchUsers') }).fill(account.email);
  await expect(row(admin.page, name).getByText(t('account.closed'))).toBeVisible();
  await row(admin.page, name).getByRole('button', { name: t('admin.reopen'), exact: true }).click();
  await expect(row(admin.page, name).getByText(t('account.pending_kyc'))).toBeVisible();

  await loginThroughUi(page, account);
  await expect(page).toHaveURL(/\/delivery\/onboarding$/);
  await expect(page.getByText(t('kyc.rejected'), { exact: false }).first()).toBeVisible();
});
