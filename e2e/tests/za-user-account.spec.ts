/**
 * Phase 23-1: the student / teacher account in real browsers. Sign up without an NID, sell through the form (the draft
 * survives a reload), run the item from My listings (pause + undo, mark sold, duplicate, delete + undo), buy and cancel
 * with a confirmation, answer proposals and follow notifications to the exact thing, deactivate and come back, the help
 * pages and the ? shortcuts. E2E_SHOTS=<folder> also saves the new screens at 390 / 768 / 1280, bn / en, light / dark.
 */
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { Api, json } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { signUpThroughUi } from '../support/flows.ts';
import { t, tr, type Lang } from '../support/i18n.ts';
import { totp } from '../support/totp.ts';
import { button, field, fillOtp, heading, loginThroughUi } from '../support/ui.ts';

const wide = { viewport: { width: 1280, height: 900 } };
interface Mine { items: { id: string; title: string; status: string }[] }
const statusOf = async (api: Api, id: string) => (await json<Mine>(api.get('/listings/mine', { item: id }))).items[0]?.status;
const undo = (page: Page) => page.getByRole('button', { name: t('mine.undo'), exact: true });
const more = (card: Locator, title: string) => card.getByRole('button', { name: t('mine.more', { title }) });

test('a new student signs up without an NID, sells through the form and runs the item from My listings', async ({ actors }) => {
  const guest = await actors.guest(wide);
  const institution = await guest.api.firstInstitution();
  const account = await signUpThroughUi(guest.page, `Student${tag()} E2E`, institution.name_en);
  const page = guest.page;
  await expect(page.getByText(t('kyc.title'), { exact: true })).toHaveCount(0); // no NID step for a student
  const api = new Api(page.context().request);
  await api.login(account);

  // the form keeps what was typed across a reload
  const title = `Organic Chemistry ${tag()}`;
  await page.goto('/app/sell');
  await field(page, 'listing.title').fill(title);
  await field(page, 'listing.description').fill('Clean copy, no highlighting.');
  await page.getByLabel(new RegExp(`^${t('listing.price')}`)).fill('380');
  await page.reload();
  await expect(field(page, 'listing.title')).toHaveValue(title);
  await expect(button(page, 'draft.discard')).toBeVisible();
  await button(page, 'listing.create').click();
  await expect(page).toHaveURL(/\/listing\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop()!;
  await page.goto('/app/sell');
  await expect(field(page, 'listing.title')).toHaveValue(''); // published: the draft is gone

  // pause, then undo from the toast
  await page.goto('/app/listings');
  const card = page.locator(`[data-entity-id="${id}"]`);
  await expect(card.getByText(title)).toBeVisible();
  await card.getByRole('button', { name: t('mine.pause'), exact: true }).click();
  await expect.poll(() => statusOf(api, id)).toBe('paused');
  await undo(page).click();
  await expect.poll(() => statusOf(api, id)).toBe('active');

  // duplicate from the menu: a paused copy
  await more(card, title).click();
  await page.getByRole('button', { name: t('mine.duplicate'), exact: true }).click();
  await expect(page.getByText(t('mine.done.duplicate')).first()).toBeVisible();
  await expect.poll(async () => (await json<Mine>(api.get('/listings/mine'))).items.length).toBe(2);

  // mark sold asks first
  await more(card, title).click();
  await page.getByRole('button', { name: t('mine.markSold'), exact: true }).click();
  const ask = page.getByRole('dialog', { name: t('mine.ask.mark_sold_one') });
  await ask.getByRole('button', { name: t('mine.markSold'), exact: true }).click();
  await expect.poll(() => statusOf(api, id)).toBe('sold');

  // delete asks, and the toast brings it back
  await more(card, title).click();
  await page.getByRole('button', { name: t('mine.delete'), exact: true }).click();
  await page.getByRole('dialog', { name: t('mine.ask.delete_one') }).getByRole('button', { name: t('mine.delete') }).click();
  await expect.poll(() => statusOf(api, id)).toBe('archived');
  await undo(page).click();
  await expect.poll(() => statusOf(api, id)).toBe('sold');
});

test('a buyer sees the progress and cancels only after confirming; the seller finds it under Sales orders', async ({ actors }) => {
  const seller = await actors.user('Nadia');
  const buyer = await actors.user('Imran', wide);
  const listing = await seller.api.createListing({ title: `Desk Lamp ${tag()}` });
  const order = await buyer.api.placeOrder(listing.id);

  await buyer.page.goto(`/app/orders/${order.id}`);
  await buyer.page.getByRole('button', { name: t('order.cancel'), exact: true }).click();
  const ask = buyer.page.getByRole('dialog', { name: t('order.confirm.cancelTitle') });
  await ask.getByRole('button', { name: t('common.cancel'), exact: true }).click(); // changed my mind
  expect((await buyer.api.order(order.id)).status).toBe('placed');
  await buyer.page.getByRole('button', { name: t('order.cancel'), exact: true }).click();
  await buyer.page.getByRole('dialog', { name: t('order.confirm.cancelTitle') }).getByRole('button', { name: t('order.confirm.cancelYes') }).click();
  await expect.poll(async () => (await buyer.api.order(order.id)).status).toBe('cancelled');

  await seller.page.goto('/app/sales');
  await expect(seller.page.getByText(order.order_no).first()).toBeVisible();
});

test('the poster shortlists and declines; the applicant follows the notice to that proposal', async ({ actors }) => {
  const poster = await actors.user('Poster', wide);
  const applicant = await actors.user('Tutor', wide);
  const title = `Tutor for Data Structures ${tag()}`;
  const posting = await json<{ id: string }>(poster.api.post('/postings', { post_type: 'task', title, description: 'Two sessions on trees and graphs before the final exam.', budget_min: '500' }));
  await json(applicant.api.post(`/postings/${posting.id}/proposals`, { cover_letter: 'I scored A+ in DS and have tutored juniors.', bid_amount: '800', eta_days: 3 }));

  await poster.page.goto(`/jobs/${posting.id}#proposals`);
  const proposal = poster.page.locator('article').filter({ hasText: applicant.fullName });
  await proposal.getByRole('button', { name: t('jobs.shortlist'), exact: true }).click();
  await expect(proposal.getByText(t('jobs.proposalStatus.shortlisted'))).toBeVisible();
  await proposal.getByRole('button', { name: t('jobs.decline'), exact: true }).click();
  await proposal.getByRole('button', { name: `${t('common.confirm')}: ${t('jobs.decline')}` }).click();
  await expect(proposal.getByText(t('jobs.proposalStatus.rejected'))).toBeVisible();

  await applicant.page.goto('/app/notifications');
  await applicant.page.getByRole('button', { name: new RegExp(t('notice.proposal_rejected', { title }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
  await expect(applicant.page).toHaveURL(new RegExp(`/app/proposals\\?item=${posting.id}`));
  await expect(applicant.page.locator(`[data-entity-id="${posting.id}"]`)).toHaveClass(/arrival-highlight/);
});

test('an admin takedown reaches the seller, who lands on that item with the reason', async ({ actors, admin }) => {
  const seller = await actors.user('Nadia', wide);
  const listing = await seller.api.createListing({ title: `Lab Coat ${tag()}` });
  const a = await admin.api();
  expect((await a.post(`/admin/listings/${listing.id}/remove`, { reason: 'Photos show a different item' })).ok()).toBe(true);

  await seller.page.goto('/app/notifications');
  await seller.page.getByRole('button', { name: new RegExp(listing.title) }).first().click();
  await expect(seller.page).toHaveURL(new RegExp(`/app/listings\\?item=${listing.id}`));
  const card = seller.page.locator(`[data-entity-id="${listing.id}"]`);
  await expect(card.getByText(t('mine.reason', { reason: 'Photos show a different item' }))).toBeVisible();
  await expect(card).toHaveClass(/arrival-highlight/);
});

test('deactivating needs the password and a code, hides the listings, and signing in brings everything back', async ({ actors }) => {
  actors.allow(/^http 401 \S*\/auth\/refresh/, 'the old session is gone after deactivating');
  const seller = await actors.user('Leaving', wide);
  const listing = await seller.api.createListing({ title: `Stethoscope ${tag()}` });
  const page = seller.page;
  await loginThroughUi(page, seller);
  await page.goto('/app/settings/privacy');
  await button(page, 'leave.deactivate').click();
  const dialog = page.getByRole('dialog', { name: t('leave.deactivate') });
  await field(dialog, 'auth.password').fill(seller.password);
  await fillOtp(dialog, 'auth.totpEnter', await totp(seller.secret));
  await dialog.getByRole('button', { name: t('leave.deactivateYes') }).click();
  await expect(page).toHaveURL(/\/$/);

  const visitor = await actors.guest();
  expect((await visitor.api.get(`/listings/${listing.id}`)).status()).toBe(404);
  await loginThroughUi(page, seller);
  await expect(page).toHaveURL(/\/app$/);
  expect((await visitor.api.get(`/listings/${listing.id}`)).status()).toBe(200);
});

test('help, policies and the shortcut list', async ({ actors }) => {
  const student = await actors.user('Keys', wide);
  await student.page.goto('/help');
  await expect(heading(student.page, t('help.title'))).toBeVisible();
  await student.page.getByText(t('help.q.account')).click();
  await expect(student.page.getByText(t('help.a.account'))).toBeVisible();
  for (const [to, key] of [['/terms', 'legal.terms'], ['/privacy', 'legal.privacy'], ['/community', 'legal.community'], ['/refunds', 'legal.refunds']] as const) {
    await student.page.goto(to);
    await expect(student.page.getByRole('heading', { level: 1, name: t(key) })).toBeVisible();
    await expect(student.page.getByText(t('legal.notReviewed'))).toBeVisible();
  }

  await student.page.goto('/app');
  await expect(student.page.getByRole('heading', { level: 1 })).toBeVisible();
  await student.page.keyboard.press('Shift+?');
  const list = student.page.getByRole('dialog', { name: t('shortcuts.title') });
  await expect(list.getByText(t('nav.myListings'))).toBeVisible();
  await student.page.keyboard.press('Escape');
  await student.page.keyboard.press('g');
  await student.page.keyboard.press('l');
  await expect(student.page).toHaveURL(/\/app\/listings$/);
});

test('screenshots of the user account at 390 / 768 / 1280, bn / en, light / dark; nothing scrolls sideways', async ({ actors }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(45 * 60_000);
  const seller = await actors.user('Nadia');
  const buyer = await actors.user('Imran');
  const listing = await seller.api.createListing({ title: `Engineering Drawing Set ${tag()}` });
  await seller.api.createListing({ title: `Anatomy Atlas ${tag()}`, quantity: 1 });
  const order = await buyer.api.placeOrder(listing.id);
  const posting = await json<{ id: string }>(seller.api.post('/postings', { post_type: 'task', title: `Proofread my thesis ${tag()}`, description: 'Forty pages, English, before the end of the month.', budget_min: '1500' }));
  await json(buyer.api.post(`/postings/${posting.id}/proposals`, { cover_letter: 'I edit for the department journal.', bid_amount: '1800', eta_days: 5 }));

  const pages: [string, string, (p: Page, l: Lang) => Promise<void>][] = [
    ['dashboard', '/app', async (p) => { await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); }],
    ['my-listings', '/app/listings', async (p) => { await expect(p.locator(`[data-entity-id="${listing.id}"]`).first()).toBeVisible(); }],
    ['edit-listing', `/app/listings/${listing.id}/edit`, async (p, l) => { await expect(p.getByRole('heading', { name: tr(l, 'listing.editTitle') })).toBeVisible(); }],
    ['sales', '/app/sales', async (p) => { await expect(p.getByText(order.order_no).first()).toBeVisible(); }],
    ['order', `/app/orders/${order.id}`, async (p) => { await expect(p.getByText(order.order_no).first()).toBeVisible(); }],
    ['proposals-inbox', `/jobs/${posting.id}#proposals`, async (p) => { await expect(p.locator('article').first()).toBeVisible(); }],
    ['reviews', '/app/reviews', async (p) => { await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); }],
    ['settings-profile', '/app/settings/profile', async (p) => { await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); }],
    ['settings-privacy', '/app/settings/privacy', async (p, l) => { await expect(p.getByText(tr(l, 'leave.title'))).toBeVisible(); }],
    ['help', '/help', async (p, l) => { await expect(p.getByRole('heading', { level: 1, name: tr(l, 'help.title') })).toBeVisible(); }],
    ['refunds', '/refunds', async (p, l) => { await expect(p.getByRole('heading', { level: 1, name: tr(l, 'legal.refunds') })).toBeVisible(); }],
  ];
  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const who = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
        await who.api.login(seller);
        for (const [name, to, ready] of pages) {
          await who.page.goto(to);
          await ready(who.page, lang);
          expect(await who.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${width} ${lang} scrolls sideways`).toBeLessThanOrEqual(0);
          await who.page.screenshot({ path: path.join(folder!, `user-${name}-${width}-${lang}-${scheme}.png`), fullPage: true });
        }
        await who.context.close();
      }
    }
  }
});
