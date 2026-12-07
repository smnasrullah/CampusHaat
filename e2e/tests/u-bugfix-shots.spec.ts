/**
 * Phase 19-5: pictures of the screens the sweep changed, at 390 / 768 / 1280 px, Bangla / English, light / dark.
 * Runs only with E2E_SHOTS=<folder>. Each picture is also checked: nothing scrolls sideways, no console error.
 *   - the admin audit log with enough rows for a long page bar (it used to run past a phone)
 *   - a job page right after a proposal is sent (the "sent" message used to vanish)
 *   - the public footer with the language and theme buttons inside it
 */
import fs from 'node:fs';
import path from 'node:path';
import { json } from '../support/api.ts';
import { tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { tr, type Lang } from '../support/i18n.ts';

const SHOTS = process.env.E2E_SHOTS;
const LOOKS = [390, 768, 1280].flatMap((width) => (['bn', 'en'] as Lang[]).flatMap((lang) => (['light', 'dark'] as const).map((scheme) => ({ width, lang, scheme }))));

test('screenshots of the bug-fix screens', async ({ actors }) => {
  test.skip(!SHOTS, 'set E2E_SHOTS=<folder>');
  test.setTimeout(900_000);
  const dir = path.join(SHOTS!, 'phase-19-5');
  fs.mkdirSync(dir, { recursive: true });

  // enough audit rows for eight pages: every list an admin opens is written to the log
  const admin = await actors.adminPage();
  for (let i = 0; i < 200; i++) await json(admin.api.get('/admin/users'));

  const poster = await actors.user('ShotPoster');
  const post = await json(poster.api.post('/postings', { post_type: 'task', visibility: 'public', title: `Shot task ${tag()}`, description: 'Typeset a short report in LaTeX before the submission date.', budget_min: '500', budget_max: '900' }));

  for (const look of LOOKS) {
    const name = `${look.width}-${look.lang}-${look.scheme}`;
    const opts = { lang: look.lang, colorScheme: look.scheme, viewport: { width: look.width, height: look.width < 500 ? 844 : 900 } };
    const sideways = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

    const a = await actors.adminPage(opts);
    await a.page.goto('/admin/audit');
    await a.page.waitForLoadState('networkidle');
    expect(await sideways(a.page), `audit ${name}`).toBeLessThanOrEqual(0);
    await a.page.screenshot({ path: path.join(dir, `audit-${name}.png`), fullPage: true });

    const f = await actors.user('ShotFreelancer', opts);
    await f.page.goto(`/jobs/${post.id}`);
    await f.page.getByLabel(tr(look.lang, 'jobs.cover'), { exact: true }).fill('I have typeset several theses with LaTeX and can start at once.');
    await f.page.getByLabel(tr(look.lang, 'jobs.bid'), { exact: true }).fill('700');
    await f.page.getByRole('button', { name: tr(look.lang, 'jobs.apply'), exact: true }).click();
    await expect(f.page.getByText(tr(look.lang, 'jobs.proposalSaved'))).toBeVisible();
    await f.page.waitForTimeout(400);
    expect(await sideways(f.page), `job ${name}`).toBeLessThanOrEqual(0);
    await f.page.screenshot({ path: path.join(dir, `job-sent-${name}.png`), fullPage: true });

    const g = await actors.guest(opts);
    await g.page.goto('/browse');
    await g.page.waitForLoadState('networkidle');
    await g.page.getByRole('contentinfo').scrollIntoViewIfNeeded();
    expect(await sideways(g.page), `footer ${name}`).toBeLessThanOrEqual(0);
    await g.page.getByRole('contentinfo').screenshot({ path: path.join(dir, `footer-${name}.png`) });
  }
});
