/**
 * One Gmail + one phone = one account. The sign-up answer never says whether an address or number is taken
 * (docs/06), so "rejected" means: the same answer, but no second account can come out of it.
 */
import { json, refused } from '../support/api.ts';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { emailLinkToken, messages, smsCode } from '../support/outbox.ts';
import { button, field, heading } from '../support/ui.ts';

/** A finished sign-up for these identifiers, made over the API. */
async function signUp(api: import('../support/api.ts').Api, email: string, phone: string) {
  const institution_id = (await api.firstInstitution()).id;
  const started = await json(api.post('/auth/register', { email, phone, password: PASSWORD, full_name: 'First Owner', profession: 'student', institution_id, accept_terms: true, language: 'en' }));
  await json(api.post('/auth/register/email/verify', { token: await emailLinkToken(email) }));
  const status = await json(api.post('/auth/register/phone/verify', { registration_token: started.registration_token, code: await smsCode(phone) }));
  expect(status.completed).toBe(true);
}

test('a dot / plus / googlemail alias of a taken Gmail gets no sign-up link', async ({ actors }) => {
  const first = await actors.guest();
  const local = `ch.e2e.${tag()}`;
  await signUp(first.api, `${local}@gmail.com`, newPhone());

  const second = await actors.guest();
  const institution = (await second.api.firstInstitution()).name_en;
  const plain = local.replaceAll('.', '');
  const { page } = second;
  const trySignUp = async (alias: string) => {
    await page.goto('/register');
    await field(page, 'auth.fullName').fill('Second Person');
    await field(page, 'auth.email').fill(alias);
    await field(page, 'auth.phone').fill(newPhone());
    await field(page, 'auth.password').fill(PASSWORD);
    await field(page, 'auth.university').fill(institution);
    await page.getByRole('option', { name: institution }).first().click();
    await page.getByRole('checkbox', { name: t('auth.terms') }).check();
    await button(page, 'auth.createAccount').click();
  };

  for (const alias of [`${plain}@gmail.com`, `${local}+shop@gmail.com`]) {
    await trySignUp(alias);
    // looks like any other sign-up...
    await expect(heading(page, t('auth.verifyTitle'))).toBeVisible();
    // ...but the mail says there is already an account, and carries no link to confirm with
    await expect.poll(() => messages(alias).map((m) => m.template)).toEqual(['reg_already']);
    expect(messages(alias)[0].body).not.toContain('verify-email');
  }
  // every spelling counts as the same address: with the first sign-up that was today's third mail, so the next is refused
  const third = `${plain.slice(0, 3)}.${plain.slice(3)}@googlemail.com`;
  await trySignUp(third);
  await expect(page.getByRole('alert').getByText(t('errors.email_limit'))).toBeVisible();
  expect(messages(third)).toEqual([]);
});

test('a taken phone, written another way, cannot make a second account', async ({ actors }) => {
  const phone = newPhone();
  const first = await actors.guest();
  await signUp(first.api, newEmail(), phone);

  const { page, api } = await actors.guest();
  const institution_id = (await api.firstInstitution()).id;
  const email = newEmail();
  const written = `+880 ${phone.slice(1, 5)}-${phone.slice(5)}`;
  const started = await json(api.post('/auth/register', { email, phone: written, password: PASSWORD, full_name: 'Second Person', profession: 'student', institution_id, accept_terms: true, language: 'en' }));
  await page.goto(`/verify-email?t=${await emailLinkToken(email)}`);
  await button(page, 'auth.verifyEmailButton').click();
  await expect(page.getByText(t('auth.verifyEmailOk'))).toBeVisible();

  await expect.poll(() => messages(`+88${phone}`).length).toBe(2);
  const codes = messages(`+88${phone}`).map((m) => /(?<!\d)(\d{6})(?!\d)/.exec(m.body)![1]);
  // two messages for this number: only the one for this sign-up is accepted, and then the account is refused
  let last;
  for (const code of codes) {
    last = await api.post('/auth/register/phone/verify', { registration_token: started.registration_token, code });
    if (last.status() === 409) break;
  }
  expect(last!.status()).toBe(409);
  expect((await last!.json()).detail.code).toBe('identifier_in_use');
  await refused(api.post('/auth/login', { identifier: email, password: PASSWORD }), 401, 'invalid_credentials');
});
