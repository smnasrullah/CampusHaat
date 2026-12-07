/** A private post only the invitee sees -> proposal -> hire -> milestone to payment -> close -> reviews. */
import type { Page } from '@playwright/test';
import { json, refused } from '../support/api.ts';
import { newTrxId, tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { button, field, heading } from '../support/ui.ts';

/** Buttons that ask once more before acting. */
async function confirmed(page: Page, key: string) {
  await button(page, key).click();
  await page.getByRole('button', { name: `${t('common.confirm')}: ${t(key)}`, exact: true }).click();
}

test('private job: visibility, hire, milestone, review', async ({ actors }) => {
  actors.allow(/^http 404 \S*\/postings\/[0-9a-f-]{36}$/, 'an outsider is told a private post does not exist');
  const [client, freelancer, outsider] = await Promise.all([actors.verified('Client'), actors.verified('Invitee'), actors.verified('Outsider')]);
  const title = `Thesis typesetting ${tag()}`;

  await client.page.goto('/app/posts/new');
  await field(client.page, 'jobs.visibility').selectOption('private');
  await field(client.page, 'listing.title').fill(title);
  await field(client.page, 'listing.description').fill('Typeset a forty page thesis in LaTeX before submission.');
  const invite = client.page.getByRole('textbox', { name: t('jobs.invite.field') });
  await invite.fill(freelancer.email);
  await button(client.page, 'common.add').click();
  await expect(invite).toHaveValue('');
  await button(client.page, 'jobs.post').click();
  await expect(client.page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
  const postingId = client.page.url().split('/').pop()!;

  // the outsider cannot find it, open it, or apply
  await outsider.page.goto('/jobs');
  await field(outsider.page, 'common.search').fill(title);
  await expect(outsider.page.getByText(t('jobs.empty'))).toBeVisible();
  await outsider.page.goto(`/jobs/${postingId}`);
  await expect(outsider.page.getByText(t('errors.posting_not_found'))).toBeVisible();
  await refused(outsider.api.get(`/postings/${postingId}`), 404, 'posting_not_found');

  // the invitee finds it and applies
  await freelancer.page.goto('/jobs');
  await button(freelancer.page, 'jobs.invitations').click();
  await freelancer.page.getByRole('link', { name: new RegExp(title) }).click();
  await field(freelancer.page, 'jobs.cover').fill('I have typeset several theses with LaTeX.');
  await field(freelancer.page, 'jobs.bid').fill('1500');
  await button(freelancer.page, 'jobs.apply').click();
  await expect(freelancer.page.getByText(t('jobs.proposalSaved'))).toBeVisible();

  await client.page.reload();
  await confirmed(client.page, 'jobs.accept');
  await client.page.getByRole('link', { name: new RegExp(freelancer.fullName) }).click();
  await expect(client.page).toHaveURL(/\/app\/contracts\/[0-9a-f-]{36}$/);
  const contractUrl = client.page.url();
  const contractId = contractUrl.split('/').pop()!;
  await refused(outsider.api.get(`/contracts/${contractId}`), 404, 'contract_not_found');

  // ---- one milestone: propose -> agree -> submit -> approve -> pay -> confirm
  await field(client.page, 'listing.title').fill('First draft');
  await client.page.getByLabel(`${t('common.amount')} (৳)`, { exact: true }).fill('1500');
  await button(client.page, 'contract.propose').click();
  await expect(client.page.getByText(t('contract.waitingAgreement'))).toBeVisible();

  await freelancer.page.goto(contractUrl);
  await button(freelancer.page, 'contract.agree').click();
  await field(freelancer.page, 'contract.workNote').fill('Draft attached.');
  await field(freelancer.page, 'contract.files').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('Chapter 1') });
  await button(freelancer.page, 'contract.submitWork').click();
  await expect(freelancer.page.getByRole('button', { name: /draft\.txt/ })).toBeVisible();

  await client.page.reload();
  await confirmed(client.page, 'contract.approve');
  const trx = newTrxId();
  await field(client.page, 'order.trxId').fill(trx);
  await button(client.page, 'contract.markPaid').click();
  await expect(client.page.getByText(t('contract.unconfirmed'), { exact: false })).toBeVisible();

  await freelancer.page.reload();
  await confirmed(freelancer.page, 'contract.confirmReceived');
  await expect(freelancer.page.getByText(t('contract.confirmed'), { exact: false })).toBeVisible();

  await client.page.reload();
  await confirmed(client.page, 'contract.close');
  await expect(heading(client.page, t('contract.reviews'))).toBeVisible();

  // ---- both review each other
  for (const [who, other, comment] of [[client, freelancer, 'Careful work.'], [freelancer, client, 'Paid on time.']] as const) {
    await who.page.goto(contractUrl);
    await expect(who.page.getByText(t('contract.reviewAsk', { name: other.fullName }))).toBeVisible();
    await field(who.page, 'contract.comment').fill(comment);
    await button(who.page, 'contract.sendReview').click();
    await expect(who.page.getByText(comment)).toBeVisible();
    await expect(button(who.page, 'contract.sendReview')).toHaveCount(0);
  }
  const final = await json<{ status: string; reviews: unknown[]; paid_total: string }>(client.api.get(`/contracts/${contractId}`));
  expect(final).toMatchObject({ status: 'completed', paid_total: '1500.00' });
  expect(final.reviews).toHaveLength(2);
});
