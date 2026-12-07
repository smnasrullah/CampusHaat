/** Sign-up and NID through the screens, shared by the specs that start from them. */
import type { Page } from '@playwright/test';
import type { AccountType } from './api.ts';
import { newEmail, newNid, newPhone, PASSWORD, pngFile, tag } from './data.ts';
import { expect } from './fixtures.ts';
import { t } from './i18n.ts';
import { totp } from './totp.ts';
import { button, field, fillOtp, heading } from './ui.ts';

/** `institution` set = a student / teacher; null = a delivery account, or a shop with `type: 'shop'`. */
export async function signUpThroughUi(page: Page, fullName: string, institution: string | null, type: 'delivery' | 'shop' = 'delivery') {
  const email = newEmail();
  const phone = newPhone();
  await page.goto(institution ? '/register' : `/${type}/register`);
  await field(page, 'auth.fullName').fill(fullName);
  await field(page, 'auth.email').fill(email);
  await field(page, 'auth.phone').fill(phone);
  await field(page, 'auth.password').fill(PASSWORD);
  if (institution) {
    await field(page, 'auth.university').fill(institution);
    await page.getByRole('option', { name: institution }).first().click();
  } else if (type === 'shop') {
    await field(page, 'shop.name').fill(`Campus Books ${tag()}`);
    await field(page, 'shop.address').fill(`Shop ${tag()}, Nilkhet Market, Dhaka`);
    await field(page, 'join.shop.district').selectOption({ label: 'Dhaka' });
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
  await expect(page).toHaveURL(institution ? /\/app$/ : new RegExp(`/${type}/onboarding$`));
  return { email, phone, secret, password: PASSWORD, backupCodes, accountType: (institution ? 'user' : type) as AccountType };
}

export async function sendNid(page: Page, name: string) {
  await field(page, 'kyc.nid').fill(newNid());
  await field(page, 'kyc.nameOnNid').fill(name);
  await field(page, 'kyc.dob').fill('2001-05-17');
  await field(page, 'kyc.front').setInputFiles(pngFile('front.png'));
  await field(page, 'kyc.back').setInputFiles(pngFile('back.png'));
  await button(page, 'kyc.send').click();
  await expect(page.getByText(t('onboarding.nidWaiting'))).toBeVisible();
}

/** The NID queue is a split view: the queue beside the review of the person picked. */
export const queueItem = (page: Page, name: string) => page.getByRole('list', { name: t('admin.kycQueue') }).getByRole('button', { name: new RegExp(name) });
export async function openSubmission(page: Page, name: string) {
  await page.goto('/admin/kyc');
  await queueItem(page, name).first().click();
  const review = page.locator('[data-kyc-review]');
  await expect(review.getByText(name).first()).toBeVisible();
  // the NID photos reach the admin through an authenticated request, never a public URL
  await expect(review.getByRole('img', { name: t('kyc.front') })).toHaveAttribute('src', /^blob:/);
  return review;
}
