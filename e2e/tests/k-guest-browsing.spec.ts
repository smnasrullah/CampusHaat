/**
 * Without an account: browse products, see job teasers, hit a gate, sign in and come back to what was being done.
 * Private and university posts never show. Every API answer a visitor's browser receives is captured and checked.
 * E2E_SHOTS=<folder> also saves screenshots of the guest screens (390 / 1280 px, bn / en, light / dark).
 */
import type { Page, Response } from '@playwright/test';
import { json, refused } from '../support/api.ts';
import { newEmail, newNid, newPhone, PASSWORD, pngFile, tag } from '../support/data.ts';
import { expect, test, type Actors } from '../support/fixtures.ts';
import { t, tr, type Lang } from '../support/i18n.ts';
import { totp } from '../support/totp.ts';
import { button, field, fillOtp, heading } from '../support/ui.ts';

const CARD_KEYS = ['budget_max', 'budget_min', 'created_at', 'description_excerpt', 'id', 'institution_name', 'post_type', 'proposal_count', 'skills', 'title'];
const LISTING_KEYS = [
  'author', 'brand', 'category_id', 'condition', 'course_code', 'created_at', 'department', 'description', 'district', 'edition', 'id', 'images',
  'institution', 'institution_id', 'isbn', 'kind', 'price', 'publisher', 'quantity', 'rating', 'rating_count', 'status', 'title',
];
const keys = (o: object) => Object.keys(o).sort();

/** Every API answer the page receives from now on (the network tab, as data). */
function capture(page: Page) {
  const seen: { path: string; status: number; body: string }[] = [];
  const pending: Promise<void>[] = [];
  page.on('response', (r: Response) => {
    const path = new URL(r.url()).pathname;
    if (!path.startsWith('/api/v1/') || path.startsWith('/api/v1/media/')) return;
    pending.push(r.text().then((body) => { seen.push({ path, status: r.status(), body }); }, () => {}));
  });
  return { seen, settled: () => Promise.all(pending) };
}

/** The sign-in form the visitor was sent to: no goto, so ?next= stays. */
async function signIn(page: Page, who: { email: string; password: string; secret: string }) {
  await field(page, 'auth.identifier').fill(who.email);
  await field(page, 'auth.password').fill(who.password);
  await page.locator('form').getByRole('button', { name: t('nav.login'), exact: true }).click();
  await fillOtp(page, 'auth.totpEnter', await totp(who.secret));
}

async function seller(actors: Actors) {
  const s = await actors.verified('Seller', { fullName: `Nusrat Zzprivate${tag()}` });
  const categories = await json<{ id: string; name_en: string; parent_id: string | null; kind: string }[]>(s.api.get('/categories', { kind: 'book' }));
  const category = categories.find((c) => !c.parent_id)!;
  const title = `Guest Atlas ${tag()}`;
  const listing = await s.api.createListing({ title, category_id: category.id, description: 'Clean copy. Call 01712-345678.' });
  return { ...s, listing, title, category };
}

test('a visitor browses by category, opens a product and sees no private details', async ({ actors }) => {
  const s = await seller(actors);
  const { page } = await actors.guest();
  const net = capture(page);

  await page.goto('/browse');
  await expect(page.getByRole('banner').getByRole('link', { name: t('nav.login'), exact: true })).toBeVisible();
  await field(page, 'listing.category').selectOption(s.category.id);
  await page.getByRole('searchbox', { name: t('common.search') }).fill(s.title);
  await page.getByRole('link', { name: s.title, exact: true }).click();
  await expect(heading(page, s.title)).toBeVisible();
  await expect(page.getByText('Nusrat', { exact: true })).toBeVisible();
  for (const key of ['listing.buyNow', 'cart.add', 'wishlist.add', 'listing.chat']) await expect(button(page, key)).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(s.title));

  await net.settled();
  const detail = net.seen.find((r) => r.path === `/api/v1/listings/${s.listing.id}`)!;
  expect(keys(JSON.parse(detail.body))).toEqual([...LISTING_KEYS, 'seller', 'shop_slug'].sort());
  expect(JSON.parse(detail.body).shop_slug, 'a student seller has no shop page').toBeNull();
  const list = net.seen.filter((r) => r.path === '/api/v1/listings').at(-1)!;
  expect(keys(JSON.parse(list.body).items[0])).toEqual(LISTING_KEYS);
  const everything = net.seen.map((r) => r.body).join('\n');
  for (const secret of [s.id, s.email, 'Zzprivate', '01712-345678', 'seller_id']) expect(everything, secret).not.toContain(secret);
  expect(net.seen.filter((r) => r.path.startsWith('/api/v1/users/'))).toEqual([]);
});

test('Buy asks to log in, then returns to the product with the checkout open', async ({ actors }) => {
  const s = await seller(actors);
  const buyer = await actors.verified('Buyer');
  const { page } = await actors.guest(); // buyer's account, in a browser that is signed out

  await page.goto(`/listing/${s.listing.id}`);
  await button(page, 'listing.buyNow').click();
  await page.getByRole('dialog').getByRole('link', { name: t('nav.login'), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/login\\?next=%2Flisting%2F${s.listing.id}`));
  await signIn(page, buyer);
  await expect(page).toHaveURL(new RegExp(`/listing/${s.listing.id}$`));
  await expect(page.getByRole('dialog', { name: t('checkout.title') })).toBeVisible();

  // asked once only
  await page.reload();
  await expect(button(page, 'listing.buyNow')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an outside link cannot send someone away after sign-in, or act for them', async ({ actors }) => {
  const s = await seller(actors);
  const buyer = await actors.verified('Buyer');
  const { page } = await actors.guest();
  await page.goto('/login?next=//evil.example/x');
  await signIn(page, buyer);
  await expect(page).toHaveURL(/\/app$/);
  await page.goto(`/listing/${s.listing.id}?do=cart`);
  await expect(button(page, 'cart.add')).toBeVisible();
  expect(await json(buyer.api.get('/cart'))).toEqual([]);
});

test('jobs: teasers and a gate; private and university posts never appear', async ({ actors }) => {
  actors.allow(/^http 404 \S*\/public\/postings\/[0-9a-f-]{36}$/, 'a visitor is told a private post does not exist');
  const client = await actors.verified('Client', { fullName: `Karim Zzposter${tag()}` });
  const friend = await actors.verified('Friend');
  const mark = tag();
  const body = (name: string) => ({
    post_type: 'task', title: `${name} typesetting ${mark}`, budget_min: '500', skills: ['latex'],
    description: `${'Typeset a forty page thesis before the submission date. '.repeat(4)}ZZHIDDEN${mark}`,
  });
  const pub = await json(client.api.post('/postings', { ...body('Public'), visibility: 'public' }));
  const uni = await json(client.api.post('/postings', { ...body('University'), visibility: 'university' }));
  const prv = await json(client.api.post('/postings', { ...body('Private'), visibility: 'private', invites: [{ email: friend.email }] }));

  const { page, api } = await actors.guest();
  const net = capture(page);
  await page.goto('/jobs');
  // the answer to the search itself: other specs' posts are on the unfiltered board
  const searched = page.waitForResponse((r) => r.url().includes('/public/postings?') && new URL(r.url()).searchParams.get('q') === mark);
  await field(page, 'common.search').fill(mark);
  const board = await (await searched).json();
  await expect(page.getByRole('link', { name: new RegExp(pub.title) })).toBeVisible();
  await expect(page.getByText(uni.title)).toHaveCount(0);
  await expect(page.getByText(prv.title)).toHaveCount(0);
  await page.getByRole('link', { name: new RegExp(pub.title) }).click();
  const gate = page.getByTestId('gate');
  await expect(gate.getByRole('heading', { name: t('guest.jobTitle') })).toBeVisible();
  await expect(gate.getByRole('link', { name: t('nav.register'), exact: true })).toHaveAttribute('href', `/join?next=%2Fjobs%2F${pub.id}`);
  expect(await page.content()).not.toContain(`ZZHIDDEN${mark}`); // not blurred: not there

  for (const hidden of [uni, prv]) {
    await page.goto(`/jobs/${hidden.id}`);
    await expect(page.getByText(t('guest.jobGone'))).toBeVisible();
    await refused(api.get(`/public/postings/${hidden.id}`), 404, 'posting_not_found');
    await refused(api.get(`/postings/${hidden.id}`), 401, 'not_authenticated');
  }

  await net.settled();
  const teaser = net.seen.find((r) => r.path === `/api/v1/public/postings/${pub.id}`)!;
  expect(keys(JSON.parse(teaser.body))).toEqual([...CARD_KEYS, 'requires_login'].sort());
  expect(board.items.map((x: { id: string }) => x.id)).toEqual([pub.id]);
  expect(keys(board.items[0])).toEqual(CARD_KEYS);
  const everything = net.seen.map((r) => r.body).join('\n');
  for (const secret of [client.id, client.email, 'Zzposter', `ZZHIDDEN${mark}`, 'poster_id', uni.title, prv.title]) expect(everything, secret).not.toContain(secret);

  // log in from the gate: back on the same post, in full
  await page.goto(`/jobs/${pub.id}`);
  await page.getByTestId('gate').getByRole('link', { name: t('nav.login'), exact: true }).click();
  await signIn(page, friend);
  await expect(page).toHaveURL(new RegExp(`/jobs/${pub.id}$`));
  await expect(page.getByText(`ZZHIDDEN${mark}`)).toBeVisible();
  await expect(button(page, 'jobs.apply')).toBeVisible();
});

test('signing up from a gate as a student returns there, and the student may buy at once (no NID)', async ({ actors }) => {
  const s = await seller(actors);
  const { page, api } = await actors.guest();
  const institution = (await api.firstInstitution()).name_en;

  await page.goto(`/listing/${s.listing.id}`);
  await button(page, 'listing.buyNow').click();
  await page.getByRole('dialog').getByRole('link', { name: t('nav.register'), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/join\\?next=%2Flisting%2F${s.listing.id}$`));
  await page.getByRole('link', { name: t('join.user.cta'), exact: true }).click();
  await field(page, 'auth.fullName').fill(`Newcomer${tag()} E2E`);
  await field(page, 'auth.email').fill(newEmail());
  await field(page, 'auth.phone').fill(newPhone());
  await field(page, 'auth.password').fill(PASSWORD);
  await field(page, 'auth.university').fill(institution);
  await page.getByRole('option', { name: institution }).first().click();
  await page.getByRole('checkbox', { name: t('auth.terms') }).check();
  await button(page, 'auth.createAccount').click();
  await button(page, 'auth.continue').click();
  await page.getByText(t('auth.totpManual')).click();
  const secret = (await page.locator('details code').innerText()).trim();
  await fillOtp(page, 'auth.totpEnter', await totp(secret));
  await button(page, 'auth.backupDone').click();

  await expect(page).toHaveURL(new RegExp(`/listing/${s.listing.id}$`));
  await expect(page.getByText(t('kyc.bannerWaiting'))).toHaveCount(0);
  // the purchase the guest started picks up again (Phase 15 return-to): the checkout, not a gate or an NID step
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog', { name: t('guest.otherTypeTitle') })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: t('guest.promptTitle') })).toHaveCount(0);
});

test('screenshots of the guest screens', async ({ actors }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  const s = await seller(actors);
  const client = await actors.verified('Client');
  const post = await json(client.api.post('/postings', { post_type: 'task', visibility: 'public', title: `Thesis typesetting ${tag()}`, description: 'Typeset a forty page thesis in LaTeX before the submission date. '.repeat(4), budget_min: '500', budget_max: '1500', skills: ['latex', 'typesetting'] }));

  for (const [width, lang, scheme] of [[390, 'bn', 'light'], [390, 'en', 'dark'], [1280, 'en', 'light'], [1280, 'bn', 'dark']] as [number, Lang, 'light' | 'dark'][]) {
    const { page, context } = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
    const shot = async (name: string) => {
      await page.waitForLoadState('networkidle');
      // nothing may scroll sideways on a phone
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), name).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${folder}/${name}-${width}-${lang}-${scheme}.png` });
    };
    await page.goto(`/jobs`);
    await shot('jobs');
    await page.goto(`/jobs/${post.id}`);
    await expect(page.getByTestId('gate')).toBeVisible();
    await shot('job-gate');
    await page.goto(`/listing/${s.listing.id}`);
    await expect(heading(page, s.title)).toBeVisible();
    await shot('listing');
    await page.getByRole('button', { name: tr(lang, 'listing.buyNow'), exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await shot('prompt');
    await context.close();
  }
});
