/**
 * Ways of verifying an account. Project `flows` runs the shipped default (VERIFICATION_METHODS=totp): the Gmail card
 * says "coming soon" and every Gmail route is switched off. Project `email-otp` runs the same app against an API with
 * Gmail codes on (totp,email_otp) and reads the codes from the outbox: sign-up, login and password reset by Gmail,
 * then adding the authenticator and removing Gmail in the security settings.
 */
import type { Page } from '@playwright/test';
import { json, refused, type Api } from '../support/api.ts';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { emailOtp, mailCount, messages } from '../support/outbox.ts';
import { totp } from '../support/totp.ts';
import { button, field, fillOtp, heading, loginThroughUi, otpBoxes, passwordStep } from '../support/ui.ts';

const methodCard = (page: Page, key: string) => page.locator('label').filter({ has: page.getByRole('radio', { name: t(`verify.methods.${key}.title`) }) });

/** Step 1 of the sign-up form, filled in and sent. */
async function signUpDetails(page: Page, api: Api, email: string) {
  const institution = (await api.firstInstitution()).name_en;
  await page.goto('/register');
  await field(page, 'auth.fullName').fill(`Verifier${tag()} E2E`);
  await field(page, 'auth.email').fill(email);
  await field(page, 'auth.phone').fill(newPhone());
  await field(page, 'auth.password').fill(PASSWORD);
  await field(page, 'auth.university').fill(institution);
  await page.getByRole('option', { name: institution }).first().click();
  await page.getByRole('checkbox', { name: t('auth.terms') }).check();
  await button(page, 'auth.createAccount').click();
  await expect(heading(page, t('verify.chooseMethod'))).toBeVisible();
}

/** EmailCodeStep: press Send, then type the code that arrives. */
async function sendAndType(page: Page, email: string) {
  const before = mailCount(email);
  await button(page, 'verify.sendCode').click();
  await fillOtp(page, 'verify.codeLabel', await emailOtp(email, before));
}

// ------------------------------------------------------------------ shipped default: authenticator only
test.describe('authenticator only (default)', () => {
  test('the chooser shows the Gmail card as coming soon, and every Gmail route is off', async ({ actors }) => {
    const { page, api } = await actors.guest();
    const email = newEmail();
    await signUpDetails(page, api, email);
    const gmail = methodCard(page, 'email_otp');
    await expect(gmail).toContainText(t('verify.comingSoon'));
    await expect(page.getByRole('radio', { name: t('verify.methods.email_otp.title') })).toBeDisabled();
    await expect(page.getByRole('radio', { name: t('verify.methods.totp.title') })).toBeChecked();
    // the phone is only a contact number
    await expect(page.getByText(t('verify.phoneNote'))).toBeVisible();
    // a click on the card changes nothing
    await gmail.click({ force: true });
    await expect(page.getByRole('radio', { name: t('verify.methods.totp.title') })).toBeChecked();
    await button(page, 'auth.continue').click();
    await expect(heading(page, t('auth.totpTitle'))).toBeVisible();

    const token = await api.startRegistration('Gmail Off');
    await refused(api.post('/auth/register/method', { registration_token: token, method: 'email_otp' }), 404, 'method_disabled');
    await refused(api.post('/auth/email-otp/send', { purpose: 'signup', registration_token: token }), 404, 'method_disabled');
    expect(messages(email)).toEqual([]);
  });

  test('login with the authenticator: no method picker, six boxes that verify themselves', async ({ actors }) => {
    const user = await actors.user('Login');
    const { page, api } = await actors.guest();
    await passwordStep(page, user);
    await expect(page.getByRole('radiogroup')).toHaveCount(0);
    await expect(otpBoxes(page, 'auth.totpEnter')).toHaveCount(6);
    await expect(button(page, 'auth.useBackupCode')).toBeVisible();
    await fillOtp(page, 'auth.totpEnter', await totp(user.secret));
    await expect(page).toHaveURL(/\/app$/);

    const again = await json(api.post('/auth/login', { identifier: user.email, password: PASSWORD }));
    expect(again.methods.map((m: { key: string }) => m.key)).toEqual(['totp']);
    await refused(api.post('/auth/login/verify', { mfa_token: again.mfa_token, method: 'email_otp', code: '123456' }), 404, 'method_disabled');
  });
});

// ------------------------------------------------------------------ Gmail codes switched on
// the tag picks the project (playwright.config.ts): only the email-otp project's API has Gmail codes on
test.describe('Gmail codes on', { tag: '@email-otp' }, () => {
  test('sign up with a Gmail code (only the newest code works), log in with it, reset the password with it', async ({ actors }) => {
    actors.allow(/^http 400 \S*\/auth\/register\/email-otp\/verify$/, 'an old code is refused on purpose');
    const { page, api } = await actors.guest();
    const email = newEmail();
    await signUpDetails(page, api, email);
    // both cards can be chosen, and nothing is preselected
    await expect(button(page, 'auth.continue')).toBeDisabled();
    await methodCard(page, 'email_otp').click();
    await button(page, 'auth.continue').click();
    await expect(heading(page, t('auth.emailCodeTitle'))).toBeVisible();
    expect(mailCount(email)).toBe(0); // nothing is mailed until asked for

    // ask twice: the resend kills the first code
    let before = mailCount(email);
    await button(page, 'verify.sendCode').click();
    const first = await emailOtp(email, before);
    await expect(button(page, 'verify.resend')).toBeEnabled(); // after the (shortened) cooldown
    before = mailCount(email);
    await button(page, 'verify.resend').click();
    const second = await emailOtp(email, before);
    expect(second).not.toBe(first); // a fresh code (1 in a million to collide)
    await fillOtp(page, 'verify.codeLabel', first);
    await expect(page.getByRole('alert').getByText(t('errors.invalid_code'))).toBeVisible();
    await fillOtp(page, 'verify.codeLabel', second);
    // no backup codes without the authenticator; a student account has no NID step
    await expect(page).toHaveURL(/\/app$/);

    // another device: password, then a code to the same Gmail; one method, so no picker
    const other = await actors.guest();
    await passwordStep(other.page, { email, password: PASSWORD });
    await expect(other.page.getByRole('radiogroup')).toHaveCount(0);
    await expect(button(other.page, 'auth.useBackupCode')).toHaveCount(0);
    await sendAndType(other.page, email);
    await expect(other.page).toHaveURL(/\/app$/);

    // forgot password, proven with a Gmail code
    const reset = await actors.guest();
    const newPassword = `${PASSWORD}-new`;
    await reset.page.goto('/forgot');
    await field(reset.page, 'auth.identifier').fill(email);
    await methodCard(reset.page, 'email_otp').click();
    await sendAndType(reset.page, email);
    await field(reset.page, 'auth.newPassword').fill(newPassword);
    await button(reset.page, 'common.submit').click();
    await expect(reset.page).toHaveURL(/\/login$/);
    await refused(reset.api.post('/auth/login', { identifier: email, password: PASSWORD }), 401, 'invalid_credentials');
    await passwordStep(reset.page, { email, password: newPassword });
    await sendAndType(reset.page, email);
    await expect(reset.page).toHaveURL(/\/app$/);
  });

  test('a taken Gmail gets "you already have an account" and no code', async ({ actors }) => {
    const owner = await actors.guest();
    const local = `ch.e2e.${tag()}`;
    await owner.api.register('First Owner', `${local}@gmail.com`, newPhone());

    const { api } = await actors.guest();
    const alias = `${local.replaceAll('.', '')}+shop@gmail.com`;
    const token = await api.startRegistration('Second Person', alias);
    // the same answer as for a free address...
    expect(await json(api.post('/auth/register/method', { registration_token: token, method: 'email_otp' }))).toEqual({ resend_after: expect.any(Number) });
    // ...but the mail tells the owner instead of carrying a code
    await expect.poll(() => messages(alias).map((m) => m.template)).toEqual(['reg_already']);
    expect(messages(alias)[0].body).not.toMatch(/(?<!\d)\d{6}(?!\d)/);
    await refused(api.post('/auth/register/email-otp/verify', { registration_token: token, code: '123456' }), 400, 'invalid_code');
  });

  test('add the authenticator in the security settings, then remove Gmail', async ({ actors }) => {
    actors.allow(/^http 401 \S* \[session_revoked\]$/, 'removing a method signs every other session out on purpose; the second browser is still polling');
    const { page, api } = await actors.guest();
    const email = newEmail();
    // signed up by Gmail over the API: the refresh cookie signs this browser in too
    const registration_token = await api.startRegistration(`Settings${tag()} E2E`, email);
    await json(api.post('/auth/register/method', { registration_token, method: 'email_otp' }));
    await json(api.post('/auth/register/email-otp/verify', { registration_token, code: await emailOtp(email) }));

    await page.goto('/app/settings/security');
    await expect(heading(page, t('security.title'))).toBeVisible();
    const row = (key: string) => page.getByRole('listitem').filter({ has: heading(page, t(`verify.methods.${key}.title`)) });
    const badge = (key: string, state: 'enrolled' | 'notEnrolled') => expect(row(key).getByText(t(`security.${state}`), { exact: true })).toBeVisible();
    await badge('email_otp', 'enrolled');
    // Gmail is the only way in: it cannot be removed, and the page says why
    await expect(row('email_otp').getByRole('button', { name: t('common.remove'), exact: true })).toBeDisabled();
    await expect(row('email_otp')).toContainText(t('errors.last_method'));

    // add the authenticator: first a Gmail code (the only proof this person has), then the QR code
    await row('totp').getByRole('button', { name: t('security.add'), exact: true }).click();
    const add = page.getByRole('region', { name: t('security.addTotpTitle') });
    await expect(add).toContainText(t('security.confirmWith', { method: t('verify.methods.email_otp.title') }));
    await sendAndType(page, email);
    await button(add, 'auth.continue').click();
    await add.getByText(t('auth.totpManual')).click();
    const secret = (await add.locator('details code').innerText()).trim();
    await fillOtp(add, 'auth.totpEnter', await totp(secret));
    await expect(heading(add, t('auth.backupTitle'))).toBeVisible();
    await expect(add.locator('ul.font-mono > li')).toHaveCount(8);
    await button(add, 'auth.backupDone').click();
    await expect(page.getByText(t('security.added', { method: t('verify.methods.totp.title') }))).toBeVisible();
    await badge('totp', 'enrolled');

    // two methods now: the login offers both
    const other = await actors.guest();
    await passwordStep(other.page, { email, password: PASSWORD });
    await expect(other.page.getByRole('radio')).toHaveCount(2);
    await methodCard(other.page, 'totp').click();
    await fillOtp(other.page, 'auth.totpEnter', await totp(secret));
    await expect(other.page).toHaveURL(/\/app$/);

    // remove Gmail, proven with the authenticator (never with Gmail itself)
    await row('email_otp').getByRole('button', { name: t('common.remove'), exact: true }).click();
    const remove = page.getByRole('region', { name: t('security.removeTitle', { method: t('verify.methods.email_otp.title') }) });
    await expect(remove).toContainText(t('security.confirmWith', { method: t('verify.methods.totp.title') }));
    await expect(button(remove, 'security.removeConfirm')).toBeDisabled();
    await fillOtp(remove, 'auth.totpEnter', await totp(secret));
    await button(remove, 'security.removeConfirm').click();
    await expect(page.getByText(t('security.removed', { method: t('verify.methods.email_otp.title') }))).toBeVisible();
    await badge('email_otp', 'notEnrolled');
    // the authenticator is now the last way in
    await expect(row('totp').getByRole('button', { name: t('common.remove'), exact: true })).toBeDisabled();

    // and the login asks only for it
    const third = await actors.guest();
    await loginThroughUi(third.page, { email, password: PASSWORD, secret });
    await expect(third.page).toHaveURL(/\/app$/);
  });
});
