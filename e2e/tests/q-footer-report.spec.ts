/**
 * Phase 19-3 in real browsers: the footer on every layout (credit, "Google Form" as words, Report to admin), kept clear of the
 * phone's bottom bar; a member's report reaching the admin Inbox -> Reports, taken, answered with a quick reply and resolved,
 * and the answer coming back; then screenshots (E2E_SHOTS).
 */
import type { Page } from '@playwright/test';
import { json, type Account } from '../support/api.ts';
import { expect, test, type Actor } from '../support/fixtures.ts';
import { t, tr, type Lang } from '../support/i18n.ts';

const NAMES = 'S. M. Nasrullah Hamim, Mst Tamanna Akter Hira';
const FORM = 'https://forms.gle/LjoZQFhrdVNw5hfCA';
const PHONE = { width: 390, height: 844 };

const composer = (page: Page) => page.getByRole('textbox', { name: t('msg.type'), exact: true });
const log = (page: Page) => page.getByRole('log', { name: t('msg.title') });
const footer = (page: Page) => page.getByRole('contentinfo');

test('a guest sees the feedback link as words and the credit, and is asked to log in to report', async ({ actors }) => {
  const g = await actors.guest({ lang: 'en' });
  await g.page.goto('/');
  const link = footer(g.page).getByRole('link', { name: /Google Form/ });
  await expect(link).toHaveText(t('footer.feedback'));
  await expect(link).toHaveAttribute('href', FORM);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(footer(g.page)).toContainText(t('footer.madeBy', { names: NAMES }));
  await expect(footer(g.page)).not.toContainText('forms.gle');
  await footer(g.page).getByRole('button', { name: t('footer.report') }).click();
  const dialog = g.page.getByRole('dialog', { name: t('report.title') });
  await expect(dialog.getByText(t('report.guestTitle'))).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(0); // nothing anonymous is collected
  await expect(dialog.getByRole('link', { name: t('nav.login') })).toBeVisible();
});

test('a member reports, an admin takes it from the Inbox and answers, and the answer comes back', async ({ actors }) => {
  const u = await actors.user('Reporter');
  const text = 'I paid with bKash but the order still says unpaid.';

  await u.page.goto('/app');
  await footer(u.page).getByRole('button', { name: t('footer.report') }).click();
  const dialog = u.page.getByRole('dialog', { name: t('report.title') });
  const send = dialog.getByRole('button', { name: t('report.send') });
  await expect(send).toBeDisabled();
  await dialog.getByRole('button', { name: t('report.categories.payment'), exact: true }).click();
  await dialog.getByLabel(t('report.text')).fill(text);
  await expect(dialog.getByText(`${text.length} / 1500`)).toBeVisible();
  await send.click();
  await expect(dialog.getByText(t('report.sent'))).toBeVisible();
  await dialog.getByRole('link', { name: t('report.openChat') }).click();
  await expect(log(u.page).getByText(text)).toBeVisible();

  // the admin sees it in Inbox -> Reports, with no text in the list
  const admin = await actors.adminPage();
  await admin.page.goto('/admin/support?tab=reports');
  const list = admin.page.getByRole('list', { name: t('admin.support.reports.list') });
  const row = list.getByRole('button', { name: new RegExp(u.fullName) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(t('report.categories.payment'));
  await expect(row).toContainText(t('admin.support.reports.nobody'));
  await expect(list).not.toContainText('bKash');
  await row.click();
  await expect(log(admin.page).getByText(text)).toBeVisible();

  // take it, answer with a quick reply (it fills the box; the admin sends it), resolve
  await admin.page.getByRole('button', { name: t('admin.support.reports.assignToMe') }).click();
  await expect(admin.page.getByText(t('admin.support.reports.updated')).first()).toBeVisible();
  await admin.page.getByRole('group', { name: t('admin.support.quick.label') }).getByRole('button', { name: t('admin.support.quick.items.received.title') }).click();
  await expect(composer(admin.page)).toHaveValue(t('admin.support.quick.items.received.text'));
  await composer(admin.page).press('Enter');
  await expect(log(admin.page).getByText(t('admin.support.quick.items.received.text'))).toBeVisible();
  await admin.page.getByRole('button', { name: t('admin.support.reports.resolve') }).click();
  await admin.page.getByRole('button', { name: new RegExp(`^${t('admin.support.reports.status.resolved')}`) }).click();
  await expect(list.getByRole('button', { name: new RegExp(u.fullName) })).toContainText(t('admin.support.reports.status.resolved'));

  // the sender sees the answer as "CampusHaat Admin", live, and has a notification for it
  await expect(log(u.page).getByText(t('admin.support.quick.items.received.text'))).toBeVisible({ timeout: 15_000 });
  await expect(log(u.page).getByText(t('chat.adminName')).first()).toBeVisible();
  // (her chat is open, so the "new message" notification is already read: look at all of them)
  const notes = await json<{ type: string; payload: { conversation_id?: string } }[]>(u.api.get('/notifications'));
  expect(notes.map((n) => n.type)).toContain('message');
});

test('the footer is on every screen and never sits under the phone\'s bottom bar', async ({ actors }) => {
  const make = { viewport: PHONE, lang: 'en' as Lang };
  const member = await actors.user('Foot', make);
  const courier = await actors.courier('Foot', ['Dhaka'], make);
  const shop = await actors.shopkeeper('Foot', make);
  const admin = await actors.adminPage(make);
  const guest = await actors.guest(make);
  const screens: [string, Page, string, boolean, boolean][] = [
    ['public', guest.page, '/', true, true],
    ['sign-in', guest.page, '/login', false, true],
    ['member', member.page, '/app', true, true],
    ['delivery', courier.page, '/delivery', true, true],
    ['shop', shop.page, '/shop', true, true],
    ['admin', admin.page, '/admin', true, false], // admins answer reports from the Inbox: no Report button
  ];
  for (const [name, page, path, hasBar, hasReport] of screens) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(footer(page), name).toHaveCount(1);
    await expect(footer(page).getByText(t('footer.madeBy', { names: NAMES })), name).toBeInViewport();
    await expect(footer(page).getByRole('link', { name: /Google Form/ }), name).toBeVisible();
    await expect(footer(page).getByRole('button', { name: t('footer.report') }), name).toHaveCount(hasReport ? 1 : 0);
    if (hasBar) {
      const bar = await page.getByRole('navigation', { name: t('nav.quick') }).boundingBox();
      const credit = await footer(page).getByText(t('footer.madeBy', { names: NAMES })).boundingBox(); // the last line of the footer (its padding is the room for the bar)
      expect(bar, `${name} bar`).not.toBeNull();
      expect(credit!.y + credit!.height, `${name}: the footer's last line ends above the bottom bar`).toBeLessThanOrEqual(bar!.y + 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} sideways scroll`).toBeLessThanOrEqual(0);
  }
});

test('screenshots of the footer, the report box and the Inbox, no console errors, nothing scrolls sideways', async ({ actors, admin }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(30 * 60_000);
  const reporter = await actors.user('Mina');
  const shopper = await actors.shopkeeper('Rafi');
  const courier = await actors.courier('Tanvir');
  const seed = (who: Actor, category: string, text: string) => json<{ id: string; conversation_id: string }>(who.api.post('/support/reports', { category, text }));
  await seed(reporter, 'payment', 'I paid with bKash but the order still says unpaid.');
  await seed(reporter, 'bug', 'The checkout page froze on my phone and I had to start again.');
  const answered = await seed(shopper, 'account', 'My shop name has a spelling mistake and I cannot change it.');
  await seed(courier, 'delivery', 'The pickup address of my last order was wrong.');
  // an admin's answer takes that account's open reports (In progress); the reporter's two stay Open
  const adminApi = await admin.api();
  await json(adminApi.post(`/admin/support/${answered.conversation_id}/messages`, { body: 'Thank you. We are looking into it now.' }));

  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const errors: string[] = [];
        const open = async (who?: Account) => {
          const g = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
          g.page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} @ ${g.page.url()}`); });
          g.page.on('pageerror', (e) => errors.push(String(e)));
          if (who) await g.api.login(who);
          return g.page;
        };
        const shot = async (page: Page, name: string, path: string, ready: () => ReturnType<Page['locator']>, bottom = true) => {
          await page.goto(path);
          await page.waitForLoadState('networkidle');
          await expect(ready().first(), name).toBeVisible();
          if (bottom) await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} ${width}`).toBeLessThanOrEqual(0);
          await page.screenshot({ path: `${folder}/${name}-${width}-${lang}-${scheme}.png` });
        };
        const credit = (p: Page) => () => footer(p).getByText(tr(lang, 'footer.madeBy', { names: NAMES }));

        const guest = await open();
        await shot(guest, 'footer-public', '/', credit(guest));
        await shot(guest, 'footer-signin', '/login', credit(guest));
        const m = await open(reporter);
        await shot(m, 'footer-member', '/app', credit(m));
        await footer(m).getByRole('button', { name: tr(lang, 'footer.report') }).click();
        const dialog = m.getByRole('dialog', { name: tr(lang, 'report.title') });
        await dialog.getByRole('button', { name: tr(lang, 'report.categories.payment'), exact: true }).click();
        await dialog.getByLabel(tr(lang, 'report.text')).fill(lang === 'bn' ? 'আমি বিকাশে টাকা দিয়েছি কিন্তু অর্ডারে এখনও অপরিশোধিত দেখাচ্ছে।' : 'I paid with bKash but the order still says unpaid.');
        await m.screenshot({ path: `${folder}/report-dialog-${width}-${lang}-${scheme}.png` });
        const d = await open(courier);
        await shot(d, 'footer-delivery', '/delivery', credit(d));
        const s = await open(shopper);
        await shot(s, 'footer-shop', '/shop', credit(s));
        const a = await open(admin.account);
        await shot(a, 'footer-admin', '/admin', credit(a));
        await shot(a, 'admin-inbox-reports', '/admin/support?tab=reports', () => a.getByRole('list', { name: tr(lang, 'admin.support.reports.list') }).getByText(reporter.fullName), false);
        await a.getByRole('list', { name: tr(lang, 'admin.support.reports.list') }).getByRole('button', { name: new RegExp(reporter.fullName) }).first().click();
        await expect(a.getByRole('group', { name: tr(lang, 'admin.support.quick.label') })).toBeVisible();
        await expect(a.getByRole('log').getByText(/^Report · /).first()).toBeVisible(); // the chat has loaded, not its placeholder
        await a.screenshot({ path: `${folder}/admin-inbox-report-open-${width}-${lang}-${scheme}.png` });
        expect(errors, `${width} ${lang} ${scheme}`).toEqual([]);
      }
    }
  }
});
