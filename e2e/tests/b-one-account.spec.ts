/**
 * One Gmail + one phone = one account of each type (here: the student type). Sign-up never says whether an address or number is taken before the proof
 * (docs/06): the details are accepted and the method set up like for anyone, and only the proof refuses to make a
 * second account. With the authenticator app (the shipped default) nothing is mailed at all.
 */
import { json, refused } from '../support/api.ts';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { messages } from '../support/outbox.ts';
import { totp } from '../support/totp.ts';
import { button, field, fillOtp, heading } from '../support/ui.ts';

test('a dot / plus / googlemail alias of a taken Gmail cannot make a second account', async ({ actors }) => {
  actors.allow(/^http 409 \S*\/auth\/register\/totp\/confirm$/, 'the second account is refused at the proof');
  const first = await actors.guest();
  const local = `ch.e2e.${tag()}`;
  await first.api.register('First Owner', `${local}@gmail.com`, newPhone());

  const second = await actors.guest();
  const institution = (await second.api.firstInstitution()).name_en;
  const plain = local.replaceAll('.', '');
  const { page } = second;

  for (const alias of [`${plain}@gmail.com`, `${local}+shop@gmail.com`, `${plain.slice(0, 3)}.${plain.slice(3)}@googlemail.com`]) {
    await page.goto('/register');
    await field(page, 'auth.fullName').fill('Second Person');
    await field(page, 'auth.email').fill(alias);
    await field(page, 'auth.phone').fill(newPhone());
    await field(page, 'auth.password').fill(PASSWORD);
    await field(page, 'auth.university').fill(institution);
    await page.getByRole('option', { name: institution }).first().click();
    await page.getByRole('checkbox', { name: t('auth.terms') }).check();
    await button(page, 'auth.createAccount').click();
    // looks like any other sign-up...
    await expect(heading(page, t('verify.chooseMethod'))).toBeVisible();
    await button(page, 'auth.continue').click();
    await page.getByText(t('auth.totpManual')).click();
    const secret = (await page.locator('details code').innerText()).trim();
    // ...until the proof: every spelling is the same address, so no account comes out of it
    await fillOtp(page, 'auth.totpEnter', await totp(secret));
    await expect(page.getByRole('alert').getByText(t('errors.identifier_in_use'))).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);
    expect(messages(alias)).toEqual([]);
  }
});

test('a taken phone, written another way, cannot make a second account', async ({ actors }) => {
  const phone = newPhone();
  const first = await actors.guest();
  await first.api.register('First Owner', newEmail(), phone);

  const { api } = await actors.guest();
  const email = newEmail();
  const written = `+880 ${phone.slice(1, 5)}-${phone.slice(5)}`;
  const registration_token = await api.startRegistration('Second Person', email, written);
  const setup = await json(api.post('/auth/register/method', { registration_token, method: 'totp' }));
  await refused(api.post('/auth/register/totp/confirm', { registration_token, code: await totp(setup.totp_secret) }), 409, 'identifier_in_use');
  // the sign-up is gone, and so is any chance of logging in with it
  await refused(api.post('/auth/register/method', { registration_token, method: 'totp' }), 400, 'registration_expired');
  await refused(api.post('/auth/login', { identifier: email, password: PASSWORD }), 401, 'invalid_credentials');
});
