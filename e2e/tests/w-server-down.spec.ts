/** The server is gone: a calm "waking up" line first (sleeping hosts), then one full-page answer with a hint and Retry. */
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';
import { button } from '../support/ui.ts';

test('with the server gone every page says so, and Retry brings the page back', async ({ actors }) => {
  actors.allow(/^http 502 |status of 502/, 'the server is made unreachable on purpose');
  const { page } = await actors.guest();
  const api = (url: URL) => url.pathname.startsWith('/api/');
  const screen = page.getByRole('dialog').filter({ hasText: t('server.title') });

  // a host that sleeps when idle needs up to a minute: first the slim "waking up" line, the full page only after 90 s
  await page.clock.install();
  const later = (check: () => Promise<void>) => expect(async () => { await page.clock.fastForward(5_000); await check(); }).toPass({ timeout: 60_000 });

  for (const path of ['/login', '/register', '/']) { // the sign-in pages used to show nothing at all
    await page.route(api, (route) => route.fulfill({ status: 502, body: '' }));
    await page.goto(path);
    await later(() => expect(page.getByText(t('conn.waking'))).toBeVisible({ timeout: 500 }));
    await expect(screen).toBeHidden();
    await later(() => expect(screen).toBeVisible({ timeout: 500 }));
    await expect(screen.getByText(t('server.checkTitle'))).toBeVisible();

    await button(screen, 'common.retry').click();
    await expect(screen.getByText(t('server.stillDown'))).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(screen).toBeVisible();

    await page.unroute(api);
    await button(screen, 'common.retry').click();
    await expect(screen).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }
  await expect(page.getByRole('heading', { level: 1 })).toContainText(t('home.heroTitle'));
});
