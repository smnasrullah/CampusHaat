/**
 * Phase 19-2 messenger in real browsers: a stranger's message request, accept, live replies over the ticket-authenticated
 * socket, reply-to, edit, seen ticks, the support chat reaching the admin inbox; then screenshots (E2E_SHOTS).
 */
import type { Page } from '@playwright/test';
import { json, type Account } from '../support/api.ts';
import { expect, test } from '../support/fixtures.ts';
import { t, tr, type Lang } from '../support/i18n.ts';

const composer = (page: Page) => page.getByRole('textbox', { name: t('msg.type'), exact: true });
const log = (page: Page) => page.getByRole('log', { name: t('msg.title') });

async function send(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press('Enter');
  await expect(log(page).getByText(text, { exact: true })).toBeVisible();
}

test('a message request, accepted, then a live conversation with reply, edit and seen ticks', async ({ actors }) => {
  const mina = await actors.user('Mina');
  const rafi = await actors.user('Rafi');
  const conv = await json<{ id: string; request_state: string }>(mina.api.post('/conversations', { other_user_id: rafi.id }));
  expect(conv.request_state).toBe('pending');

  await mina.page.goto(`/app/messages?c=${conv.id}`);
  await expect(mina.page.getByText(t('chat.waiting', { name: rafi.fullName }))).toBeVisible();
  await send(mina.page, 'Is the physics book still available?');

  // Rafi finds it under Requests, not Chats
  await rafi.page.goto('/app/messages');
  await rafi.page.getByRole('tab', { name: new RegExp(t('msg.tabRequests')) }).click();
  await rafi.page.getByRole('tabpanel').getByText(mina.fullName).click();
  await expect(rafi.page.getByRole('region', { name: t('chat.requestTitle') })).toBeVisible();
  await rafi.page.getByRole('button', { name: t('chat.accept'), exact: true }).click();
  await expect(rafi.page.getByRole('region', { name: t('chat.requestTitle') })).toBeHidden();

  // reply to Mina's message; Mina gets it live over the socket (no reload)
  await log(rafi.page).getByText('Is the physics book still available?').hover();
  await log(rafi.page).getByRole('button', { name: t('chat.reply') }).first().click();
  await send(rafi.page, 'Yes, come to the library at 3.');
  await expect(log(mina.page).getByText('Yes, come to the library at 3.')).toBeVisible({ timeout: 15_000 });
  await expect(log(mina.page).getByText('Is the physics book still available?')).toHaveCount(2); // the message and its quote

  // Rafi has the chat open, so Mina's message is seen
  await expect(log(mina.page).getByText(t('chat.tick.seen')).first()).toBeAttached({ timeout: 15_000 });

  // edit: the other side sees the new text and "edited"
  await log(mina.page).getByRole('paragraph').filter({ hasText: 'Is the physics book still available?' }).hover();
  await log(mina.page).getByRole('button', { name: t('chat.edit') }).first().click();
  await composer(mina.page).fill('Is the physics book (2nd edition) still available?');
  await composer(mina.page).press('Enter');
  await expect(log(rafi.page).getByText('Is the physics book (2nd edition) still available?')).toBeVisible({ timeout: 15_000 });
  await expect(log(rafi.page).getByText(t('chat.edited')).first()).toBeVisible();
});

test('the support chat reaches the admin inbox and the answer comes from "CampusHaat Admin"', async ({ actors }) => {
  const u = await actors.user('Help');
  await u.page.goto('/app/messages');
  await u.page.getByRole('button', { name: t('msg.support') }).first().click();
  await send(u.page, 'My order page does not load.');

  const admin = await actors.adminPage();
  await admin.page.goto('/admin/support');
  await admin.page.getByText(u.fullName).first().click();
  await expect(log(admin.page).getByText('My order page does not load.')).toBeVisible();
  await send(admin.page, 'We are looking into it.');

  await expect(log(u.page).getByText('We are looking into it.')).toBeVisible({ timeout: 15_000 });
  await expect(log(u.page).getByText(t('chat.adminName')).first()).toBeVisible();
});

test('written offline: the messages wait, then each goes exactly once, in order, when the connection is back', async ({ actors }) => {
  actors.allow(/^requestfailed .*ERR_INTERNET_DISCONNECTED/, 'the browser is taken offline on purpose');
  actors.allow(/^console WebSocket connection to .* failed/, 'the live socket cannot connect while offline');
  const mina = await actors.user('Mina');
  const rafi = await actors.user('Rafi');
  const conv = await json<{ id: string }>(mina.api.post('/conversations', { other_user_id: rafi.id, first_message: 'Hello from the library' }));
  await mina.page.goto(`/app/messages?c=${conv.id}`);
  await expect(log(mina.page).getByText('Hello from the library', { exact: true })).toBeVisible();
  const posts: string[] = [];
  mina.page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith(`/conversations/${conv.id}/messages`)) posts.push(r.url()); });

  await mina.context.setOffline(true);
  await expect(mina.page.getByText(t('conn.offline'))).toBeVisible();
  await send(mina.page, 'Sent from the bus, one');
  await send(mina.page, 'Sent from the bus, two');
  expect(posts).toHaveLength(0); // nothing is tried while the browser says offline

  await mina.context.setOffline(false);
  await expect.poll(() => posts.length, { timeout: 15_000 }).toBe(2);
  await expect(mina.page.getByText(t('conn.back'))).toBeVisible({ timeout: 15_000 });
  const onServer = async () => (await json<{ body: string; seq: number }[]>(mina.api.get(`/conversations/${conv.id}/messages`)))
    .filter((m) => m.body.startsWith('Sent from the bus')).sort((x, y) => x.seq - y.seq).map((m) => m.body);
  await expect.poll(onServer, { timeout: 15_000 }).toEqual(['Sent from the bus, one', 'Sent from the bus, two']);
  await mina.page.waitForTimeout(3000); // a late retry or a second flush would post again
  expect(posts).toHaveLength(2);
});

test('the live socket refused on every try (Phase 24): no connection line, and replies still arrive by polling', async ({ actors }) => {
  actors.allow(/^console WebSocket connection to .* failed/, 'the live socket is refused on purpose');
  const mina = await actors.user('Mina');
  const rafi = await actors.user('Rafi');
  const conv = await json<{ id: string }>(mina.api.post('/conversations', { other_user_id: rafi.id, first_message: 'Hello from the library' }));
  expect((await rafi.api.post(`/conversations/${conv.id}/request/accept`, {})).ok()).toBe(true);
  // what a host that cannot upgrade does to every socket (the Vercel rewrite answered 404); HTTP is untouched
  let refused = 0;
  await mina.page.routeWebSocket(/\/api\/v1\/ws$/, (ws) => { refused += 1; void ws.close({ code: 1011, reason: 'no upgrade here' }); });
  await mina.page.goto(`/app/messages?c=${conv.id}`);
  await expect(log(mina.page).getByText('Hello from the library', { exact: true })).toBeVisible();
  await expect.poll(() => refused).toBeGreaterThan(0);

  await json(rafi.api.post(`/conversations/${conv.id}/messages`, { body: 'Polled, not pushed' }));
  await expect(log(mina.page).getByText('Polled, not pushed')).toBeVisible({ timeout: 15_000 });
  await expect(mina.page.locator('[data-live-paused]')).toBeAttached();
  await mina.page.waitForTimeout(5000);
  await expect(mina.page.locator('[data-connection]')).toHaveCount(0); // never "Reconnecting…", never any line
});

test('screenshots of the messenger, no console errors, nothing scrolls sideways', async ({ actors, admin }) => {
  const folder = process.env.E2E_SHOTS;
  test.skip(!folder, 'set E2E_SHOTS to a folder');
  test.setTimeout(20 * 60_000);
  // one conversation with a request, a reply and an edit, made once through the API (throwaway e2e database)
  const mina = await actors.user('Mina');
  const rafi = await actors.user('Rafi');
  const stranger = await actors.user('Tanvir');
  const conv = await json<{ id: string }>(mina.api.post('/conversations', { other_user_id: rafi.id, first_message: 'Is the physics book still available?' }));
  await json(rafi.api.post(`/conversations/${conv.id}/request/accept`));
  const first = (await json<{ id: string }[]>(rafi.api.get(`/conversations/${conv.id}/messages`)))[0];
  await json(rafi.api.post(`/conversations/${conv.id}/messages`, { body: 'Yes, come to the library at 3. 📚', reply_to_id: first.id }));
  await json(mina.api.post(`/conversations/${conv.id}/messages`, { body: 'Great, see you there!' }));
  await json(stranger.api.post('/conversations', { other_user_id: rafi.id, first_message: 'Hi, are you selling the calculator?' }));
  const support = await json<{ id: string }>(mina.api.post('/support/conversation'));
  await json(mina.api.post(`/conversations/${support.id}/messages`, { body: 'How do I change my university?' }));
  const adminApi = await admin.api();
  await json(adminApi.post(`/admin/support/${support.id}/messages`, { body: 'Open Profile and choose it there.' }));

  for (const width of [390, 768, 1280]) {
    for (const lang of ['bn', 'en'] as Lang[]) {
      for (const scheme of ['light', 'dark'] as const) {
        const errors: string[] = [];
        const open = async (who: Account) => {
          const g = await actors.guest({ lang, colorScheme: scheme, viewport: { width, height: width < 500 ? 844 : 900 } });
          g.page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} @ ${g.page.url()}`); });
          g.page.on('pageerror', (e) => errors.push(String(e)));
          await g.api.login(who);
          return g.page;
        };
        const shot = async (page: Page, name: string, path: string, ready: string) => {
          await page.goto(path);
          await page.waitForLoadState('networkidle');
          // the list and the thread can both hold the text; on a phone only one of them is shown
          await expect(page.getByText(ready, { exact: true }).filter({ visible: true }).first()).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} ${width}`).toBeLessThanOrEqual(0);
          await page.screenshot({ path: `${folder}/${name}-${width}-${lang}-${scheme}.png` });
        };
        const rafiPage = await open(rafi);
        await shot(rafiPage, 'messenger-list', '/app/messages', tr(lang, 'msg.tabChats'));
        await shot(rafiPage, 'messenger-thread', `/app/messages?c=${conv.id}`, 'Great, see you there!');
        await rafiPage.goto('/app/messages'); // on a phone the list is hidden while a thread is open
        await rafiPage.getByRole('tab', { name: new RegExp(tr(lang, 'msg.tabRequests')) }).click();
        await rafiPage.getByRole('tabpanel').getByText(stranger.fullName).click();
        await expect(rafiPage.getByRole('log').getByText('Hi, are you selling the calculator?')).toBeVisible();
        await rafiPage.screenshot({ path: `${folder}/messenger-request-${width}-${lang}-${scheme}.png` });
        await shot(await open(mina), 'messenger-support', `/app/messages?c=${support.id}`, 'Open Profile and choose it there.');
        await shot(await open(admin.account), 'admin-support', '/admin/support', mina.fullName);
        expect(errors, `${width} ${lang} ${scheme}`).toEqual([]);
      }
    }
  }
});
