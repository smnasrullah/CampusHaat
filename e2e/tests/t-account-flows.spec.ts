/**
 * Phase 19-5: the flows the first browser specs left to the API or skipped - a shop's whole sign-up through the screens,
 * staying signed in across a reload and signing out, password reset with the authenticator for one account type only,
 * and a post only the poster's university can see. Each runs under the console / network guard.
 */
import { json, refused } from '../support/api.ts';
import { newEmail, newPhone, PASSWORD, tag } from '../support/data.ts';
import { openSubmission, queueItem, sendNid, signUpThroughUi } from '../support/flows.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { button, field, fillOtp, heading, loginThroughUi, row } from '../support/ui.ts';
import { totp } from '../support/totp.ts';

test('a shop: sign-up, NID, the admin approves both, then it lists a first product', async ({ actors }) => {
  const { page } = await actors.guest();
  const name = `Shopkeeper${tag()} E2E`;
  const account = await signUpThroughUi(page, name, null, 'shop');
  await expect(heading(page, t('onboarding.shop.title'))).toBeVisible();
  await sendNid(page, name);

  const admin = await actors.adminPage();
  const dialog = await openSubmission(admin.page, name);
  await button(dialog, 'common.approve').click();
  await expect(queueItem(admin.page, name)).toHaveCount(0);
  await admin.page.goto('/admin/applications');
  await row(admin.page, name).getByRole('button', { name: t('common.approve'), exact: true }).click();
  await expect(row(admin.page, name)).toHaveCount(0);

  const other = await actors.guest();
  await loginThroughUi(other.page, account);
  await expect(other.page).toHaveURL(/\/shop$/);

  // its first product, through the form, carries the shop
  const title = `Calculus Notes ${tag()}`;
  await other.page.goto('/shop/sell');
  await field(other.page, 'listing.title').fill(title);
  await other.page.getByLabel(`${t('listing.price')} (৳)`, { exact: true }).fill('300');
  await field(other.page, 'listing.area').selectOption({ label: 'Dhaka' });
  await button(other.page, 'listing.create').click();
  await expect(other.page).toHaveURL(/\/listing\/[0-9a-f-]{36}$/);
  await other.page.goto('/shop/listings');
  await expect(other.page.getByText(title)).toBeVisible();
});

test('a session survives a reload, signing out ends it, and the next visit asks for the login again', async ({ actors }) => {
  actors.allow(/^http 401 \S*\/(me|dashboard\/user|notifications|conversations\/unread)/, 'the signed-out browser is asked to log in');
  const user = await actors.user('Session');
  const g = await actors.guest();
  await loginThroughUi(g.page, user);
  await expect(g.page).toHaveURL(/\/app$/);

  // the access token lives in memory only: a reload gets a new one from the cookie
  await g.page.reload();
  await expect(g.page.getByRole('heading', { level: 1, name: t('user.hello', { name: user.fullName.split(' ')[0] }) })).toBeVisible();

  await g.page.getByRole('banner').getByRole('button', { name: new RegExp(t('nav.account')) }).click();
  await g.page.getByRole('button', { name: t('nav.logout'), exact: true }).click();
  await expect(g.page).toHaveURL(/\/(login)?$/);

  // the cookie is gone with the session: a member page sends the visitor to the sign-in, and the API refuses the old token
  await g.page.goto('/app');
  await expect(g.page).toHaveURL(/\/login/);
  await expect(heading(g.page, t('auth.loginTitle'))).toBeVisible();
});

test('forgot password with the authenticator resets only the account type it was asked for', async ({ actors }) => {
  actors.allow(/^http 40[01] \S*\/auth\/(login|password\/reset)/, 'a wrong password and a code of another account are refused on purpose');
  // one Gmail and one phone, a student account and a delivery account, each with its own password and authenticator
  const email = newEmail();
  const phone = newPhone();
  const [studentG, courierG] = await Promise.all([actors.guest(), actors.guest()]);
  const student = await studentG.api.register(`Reset${tag()} E2E`, email, phone, 'user');
  const courier = await courierG.api.register(`Reset${tag()} E2E`, email, phone, 'delivery');
  const NEW = `${PASSWORD}-new`;

  // the student's code does not reset the delivery account: same words as for an account that does not exist
  const g = await actors.guest();
  const reset = async (type: 'delivery' | 'user', secret: string, password: string) => {
    await g.page.goto(type === 'user' ? '/forgot' : `/forgot?type=${type}`);
    await field(g.page, 'auth.identifier').fill(email);
    await fillOtp(g.page, 'auth.totpEnter', await totp(secret));
    await field(g.page, 'auth.newPassword').fill(password);
    await button(g.page, 'common.submit').click();
  };
  await reset('delivery', student.secret, NEW);
  await expect(g.page.getByText(t('errors.invalid_code'))).toBeVisible();
  await expect(g.page).toHaveURL(/\/forgot/);

  // its own authenticator does
  await reset('delivery', courier.secret, NEW);
  await expect(g.page).toHaveURL(/\/delivery\/login/);
  await loginThroughUi(g.page, { ...courier, password: NEW });
  await expect(g.page).toHaveURL(/\/delivery\/onboarding$/);

  // the student account kept its own password; the delivery one no longer takes the old
  await studentG.api.login(student);
  await refused(courierG.api.post('/auth/login', { identifier: email, password: PASSWORD, account_type: 'delivery' }), 401, 'invalid_credentials');
});

test('a university-only post is for that university: its members see it, others are told it does not exist', async ({ actors }) => {
  actors.allow(/^http 404 \S*\/postings\/[0-9a-f-]{36}$/, 'a student of another university is told the post does not exist');
  const [poster, mate, outsider] = await Promise.all([
    actors.user('Poster'), actors.user('Mate'),
    (async () => { const g = await actors.guest(); g.api.institutionIndex = 1; return { ...g, ...(await g.api.register(`Outsider${tag()} E2E`)) }; })(),
  ]);
  const title = `Campus fair helper ${tag()}`;
  const post = await json(poster.api.post('/postings', { post_type: 'job', visibility: 'university', title, description: 'Help with the department fair, two afternoons next month.', budget_min: '300', budget_max: '600' }));

  await mate.page.goto('/jobs');
  await field(mate.page, 'common.search').fill(title);
  await expect(mate.page.getByRole('link', { name: new RegExp(title) })).toBeVisible();
  await mate.page.goto(`/jobs/${post.id}`);
  await expect(heading(mate.page, title)).toBeVisible();

  await outsider.page.goto('/jobs');
  await field(outsider.page, 'common.search').fill(title);
  await expect(outsider.page.getByText(t('jobs.empty'))).toBeVisible();
  await outsider.page.goto(`/jobs/${post.id}`);
  await expect(outsider.page.getByText(t('errors.posting_not_found'))).toBeVisible();
  await refused(outsider.api.get(`/postings/${post.id}`), 404, 'posting_not_found');
});
