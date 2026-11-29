/** register + authenticator + backup codes + NID -> approved -> active; rejected -> closed -> admin reopens. */
import type { Page } from '@playwright/test';
import { json, refused } from '../support/api.ts';
import { newEmail, newNid, newPhone, PASSWORD, pngFile, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { emailLinkToken, smsCode } from '../support/outbox.ts';
import { totp } from '../support/totp.ts';
import { button, field, heading, loginThroughUi, row } from '../support/ui.ts';

async function signUpThroughUi(page: Page, fullName: string, institution: string) {
  const email = newEmail();
  const phone = newPhone();
  await page.goto('/register');
  await field(page, 'auth.fullName').fill(fullName);
  await field(page, 'auth.email').fill(email);
  await field(page, 'auth.phone').fill(phone);
  await field(page, 'auth.password').fill(PASSWORD);
  await field(page, 'auth.university').fill(institution);
  await page.getByRole('option', { name: institution }).first().click();
  await page.getByRole('checkbox', { name: t('auth.terms') }).check();
  await button(page, 'auth.createAccount').click();
  await expect(heading(page, t('auth.verifyTitle'))).toBeVisible();

  // the email link, opened in another tab; nothing is confirmed until the button is pressed
  const mail = await page.context().newPage();
  await mail.goto(`/verify-email?t=${await emailLinkToken(email)}`);
  await button(mail, 'auth.verifyEmailButton').click();
  await expect(mail.getByText(t('auth.verifyEmailOk'))).toBeVisible();
  await mail.close();

  await field(page, 'auth.smsCode').fill(await smsCode(phone));
  await button(page, 'auth.verify').click();

  await expect(heading(page, t('auth.totpTitle'))).toBeVisible();
  await page.getByText(t('auth.totpManual')).click();
  const secret = (await page.locator('details code').innerText()).trim();
  await field(page, 'auth.totpEnter').fill(await totp(secret));
  await button(page, 'auth.verify').click();

  await expect(heading(page, t('auth.backupTitle'))).toBeVisible();
  const codes = page.locator('ul.font-mono > li');
  await expect(codes).toHaveCount(8);
  const backupCodes = await codes.allInnerTexts();
  await button(page, 'auth.backupDone').click();
  await expect(page).toHaveURL(/\/app\/kyc$/);
  return { email, phone, secret, password: PASSWORD, backupCodes };
}

async function sendNid(page: Page, name: string) {
  await field(page, 'kyc.nid').fill(newNid());
  await field(page, 'kyc.nameOnNid').fill(name);
  await field(page, 'kyc.dob').fill('2001-05-17');
  await field(page, 'kyc.front').setInputFiles(pngFile('front.png'));
  await field(page, 'kyc.back').setInputFiles(pngFile('back.png'));
  await button(page, 'kyc.send').click();
  await expect(page.getByText(t('kyc.submitted'))).toBeVisible();
}

async function openSubmission(page: Page, name: string) {
  await page.goto('/admin/kyc');
  await row(page, name).first().getByRole('button', { name: t('common.view'), exact: true }).click();
  const dialog = page.getByRole('dialog');
  // the NID photos reach the admin through an authenticated request, never a public URL
  await expect(dialog.getByRole('img', { name: t('kyc.front') })).toHaveAttribute('src', /^blob:/);
  return dialog;
}

test('sign up, approved: the account becomes active and a backup code logs in', async ({ actors }) => {
  const { page, api } = await actors.guest();
  const institution = (await api.firstInstitution()).name_en;
  const name = `Applicant${tag()} E2E`;
  const account = await signUpThroughUi(page, name, institution);
  await sendNid(page, name);

  const admin = await actors.adminPage();
  const dialog = await openSubmission(admin.page, name);
  await button(dialog, 'common.approve').click();
  await expect(dialog).toBeHidden();

  await page.reload();
  await expect(page.getByText(t('kyc.approved'))).toBeVisible();

  // another device: password + a backup code instead of the authenticator; the code works once
  const other = await actors.guest();
  await loginThroughUi(other.page, account, account.backupCodes[0]);
  await expect(other.page).toHaveURL(/\/app$/);
  const again = await json(other.api.post('/auth/login', { identifier: account.email, password: PASSWORD }));
  await refused(other.api.post('/auth/login/totp', { mfa_token: again.mfa_token, code: account.backupCodes[0] }), 401, 'invalid_code');
});

test('sign up, rejected: the account closes until an admin re-opens it', async ({ actors }) => {
  const { page, api } = await actors.guest();
  const institution = (await api.firstInstitution()).name_en;
  const name = `Rejected${tag()} E2E`;
  const account = await signUpThroughUi(page, name, institution);
  await sendNid(page, name);

  const admin = await actors.adminPage();
  const dialog = await openSubmission(admin.page, name);
  await field(dialog, 'admin.rejectReason').fill('The photo is unreadable');
  await button(dialog, 'common.reject').click();
  await expect(dialog).toBeHidden();

  // signed out everywhere, and a new login says why
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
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
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/app/kyc');
  await expect(page.getByText(t('kyc.rejected'), { exact: false }).first()).toBeVisible();
  await sendNid(page, name); // and may send the NID again
});
