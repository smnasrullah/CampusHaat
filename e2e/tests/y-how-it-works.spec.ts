/**
 * Phase 20, task 1 in real browsers: the animated "How CampusHaat works" for each kind of account (scroll, buttons, keys),
 * the same story as plain cards with reduced motion and the compact version on the home page.
 * Screenshots (3 scroll positions per role, the reduced-motion cards) go to E2E_SHOTS when it is set.
 */
import type { Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '../support/fixtures.ts';
import { t, tr } from '../support/i18n.ts';

const FLOWS = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../frontend/src/features/howItWorks/flows.json'), 'utf8')).roles as Record<string, { flows: Record<string, { id: string; statuses?: string[] }[]> }>;
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const shotsDir = process.env.E2E_SHOTS;
const MOVING = { reducedMotion: 'no-preference' as const };

const counter = (page: Page) => page.getByText(/^Step \d+ of \d+$/);
const stepNo = async (page: Page) => Number((await counter(page).textContent())!.match(/Step (\d+)/)![1]);
const title = (role: string, flow: string, id: string) => t(`how.${role}.${flow}.${id}.t`);
async function shot(page: Page, name: string) {
  if (!shotsDir) return;
  fs.mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: `${shotsDir}/${name}.png` });
}

for (const [role, body] of Object.entries(FLOWS)) {
  for (const [flow, steps] of Object.entries(body.flows)) {
    test(`${role} / ${flow}: the story follows the scroll, the buttons and the arrow keys`, async ({ actors }) => {
      const g = await actors.guest({ lang: 'en', viewport: DESKTOP, ...MOVING });
      const page = g.page;
      await page.goto(`/how-it-works?role=${role}&flow=${flow}`);
      await expect(page.getByRole('tab', { name: t(`how.roles.${role}`) })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('heading', { level: 2, name: title(role, flow, steps[0].id) })).toBeVisible();
      expect(await stepNo(page)).toBe(1);
      await shot(page, `how-${role}-${flow}-1-start`);

      // scrolling moves the story (the track is taller than the screen)
      await page.mouse.move(640, 400);
      await page.mouse.wheel(0, Math.round(DESKTOP.height * 0.55 * Math.floor(steps.length / 2)));
      await expect.poll(() => stepNo(page), { timeout: 10_000 }).toBeGreaterThan(1);
      const mid = await stepNo(page);
      await expect(page.getByRole('heading', { level: 2, name: title(role, flow, steps[mid - 1].id) })).toBeVisible();
      await shot(page, `how-${role}-${flow}-2-middle`);

      // the status chip is the real one for that step
      const statuses = steps.slice(0, mid).flatMap((s) => s.statuses ?? []);
      if (statuses.length) await expect(page.getByText(t(`order.status.${statuses[statuses.length - 1]}`), { exact: true }).first()).toBeVisible();

      // buttons and keys
      await page.getByRole('button', { name: t('how.next') }).click();
      await expect.poll(() => stepNo(page)).toBe(mid + 1);
      await page.getByRole('group', { name: t('how.stage') }).focus();
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => stepNo(page)).toBe(mid);
      await page.keyboard.press('End');
      await expect.poll(() => stepNo(page), { timeout: 10_000 }).toBe(steps.length);
      await expect(page.getByRole('heading', { level: 2, name: title(role, flow, steps[steps.length - 1].id) })).toBeVisible();
      await expect(page.getByRole('button', { name: t('how.replay') })).toBeVisible();
      await expect(page.getByRole('button', { name: t('how.next') })).toBeDisabled();
      await shot(page, `how-${role}-${flow}-3-end`);
      await page.getByRole('button', { name: t('how.replay') }).click();
      await expect.poll(() => stepNo(page), { timeout: 10_000 }).toBe(1);
    });
  }
}

test('who are you: the tabs switch the story and the address keeps it', async ({ actors }) => {
  const g = await actors.guest({ lang: 'en', viewport: DESKTOP, ...MOVING });
  await g.page.goto('/how-it-works');
  await g.page.getByRole('tab', { name: t('how.roles.delivery') }).click();
  await expect(g.page).toHaveURL(/role=delivery/);
  await expect(g.page.getByRole('heading', { level: 2, name: title('delivery', 'main', 'signup') })).toBeVisible();
  await g.page.keyboard.press('ArrowRight');
  await expect(g.page.getByRole('tab', { name: t('how.roles.shop') })).toHaveAttribute('aria-selected', 'true');
  await g.page.reload();
  await expect(g.page.getByRole('heading', { level: 2, name: title('shop', 'main', 'signup') })).toBeVisible();
  await g.page.getByRole('tab', { name: t('how.roles.user') }).click();
  await g.page.getByRole('button', { name: t('how.flows.sell') }).click();
  await expect(g.page.getByRole('heading', { level: 2, name: title('user', 'sell', 'list') })).toBeVisible();
});

test('the page does not jump while the story plays (layout shift stays tiny)', async ({ actors }) => {
  const g = await actors.guest({ lang: 'en', viewport: DESKTOP, ...MOVING });
  await g.page.addInitScript(() => {
    (window as unknown as { cls: number }).cls = 0;
    new PerformanceObserver((list) => { for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { cls: number }).cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  });
  await g.page.goto('/how-it-works');
  await expect(counter(g.page)).toBeVisible();
  for (let i = 0; i < 4; i++) { await g.page.getByRole('button', { name: t('how.next') }).click(); await g.page.waitForTimeout(500); }
  expect(await g.page.evaluate(() => (window as unknown as { cls: number }).cls)).toBeLessThan(0.05);
});

test('reduced motion: the same story as readable cards, nothing animates', async ({ actors }) => {
  const g = await actors.guest({ lang: 'en', viewport: PHONE }); // guests default to reduced motion
  await g.page.goto('/how-it-works?role=user&flow=buy');
  const steps = FLOWS.user.flows.buy;
  await expect(g.page.getByRole('group', { name: t('how.stage') })).toHaveCount(0);
  for (const s of steps) await expect(g.page.getByRole('heading', { level: 2, name: title('user', 'buy', s.id) })).toBeVisible();
  expect(await g.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shot(g.page, 'how-reduced-motion-phone');
  const bn = await actors.guest({ lang: 'bn', viewport: PHONE });
  await bn.page.goto('/how-it-works?role=delivery');
  await expect(bn.page.getByRole('heading', { level: 2, name: tr('bn', 'how.delivery.main.signup.t') })).toBeVisible();
});

test('the home page tells the short story in place and links to the full one', async ({ actors }) => {
  const g = await actors.guest({ lang: 'en', viewport: DESKTOP, ...MOVING });
  await g.page.goto('/');
  const section = g.page.getByRole('region', { name: t('home.howTitle') });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('group', { name: t('how.stage') })).toBeVisible();
  await expect(counter(g.page)).toBeVisible();
  await section.getByRole('tab', { name: t('how.roles.shop') }).click();
  await expect(section.getByRole('heading', { level: 3, name: title('shop', 'main', 'signup') })).toBeVisible();
  await section.getByRole('link', { name: t('how.seeAll') }).click();
  await expect(g.page).toHaveURL(/\/how-it-works$/);
});
