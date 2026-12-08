/**
 * Phase 20, task 3: the custom cursor is visible on every background, in both themes.
 *
 * For each sample point the real mouse is moved there, the ring settles, and a 60x60 crop is taken twice: with the
 * cursor layer and with it hidden. The pixels that differ are the cursor's; each is compared with the pixel that was
 * under it (WCAG contrast). A point passes when enough of the cursor's pixels reach 3:1 against what is behind them.
 * What is measured is the ring's outline, halo and dot: the light tint inside the ring over a link (`hot`) is turned off
 * for the measured crop. That tint is meant to be faint so the text under it stays readable; counted as cursor pixels
 * it never reaches 3:1 and only dilutes the share (decided 2026-12-08). The contact sheet shows the real cursor, tint included.
 * (A white-only ring fails on a white page; the two-tone ring has dark halo pixels there, which is what is measured.)
 * Points: a grid over the page plus the hero, cards, buttons, links, inputs, images, brand-coloured areas, footer and
 * the report dialog. A contact sheet of every point is attached (and written to E2E_SHOTS when set).
 * The admin console opts out of the custom cursor (`data-cursor="system"`), so it is not sampled here.
 */
import type { BrowserContext, Page, TestInfo } from '@playwright/test';
import fs from 'node:fs';
import { expect, test } from '../support/fixtures.ts';
import { t } from '../support/i18n.ts';

const VIEW = { width: 1280, height: 800 };
const HALF = 30; // 60x60 crop
const MIN_CONTRAST = 3;
const MIN_PIXELS = 20; // the cursor must draw at least this many pixels (it is not hidden)
const MIN_SHARE = 0.25; // and at least this share of them must reach MIN_CONTRAST against what is behind
const MIN_POINTS = 30;

interface Probe { label: string; x: number; y: number; cursor: number; legible: number; share: number; best: number; crop: string; ok: boolean }

/** Elements worth a point each (the centre of the first visible match). */
const TARGETS: [string, string][] = [
  ['header', 'header'], ['logo', '[data-brand-logo]:visible'], ['heading', 'h1:visible'], ['card', '.card:visible'],
  ['primary button', 'button.bg-primary:visible, a.bg-primary:visible'], ['secondary button', 'button:visible'], ['link', 'main a[href]:visible'],
  ['text input', 'input[type=text]:visible, input[type=email]:visible, input[type=search]:visible, input:not([type]):visible'],
  ['password input', 'input[type=password]:visible'], ['image', 'main img:visible'], ['brand area', '.bg-primary:visible'], ['accent area', '.bg-accent:visible'],
  ['footer', 'footer'], ['category chip', '[role=tab]:visible'], ['paragraph', 'main p:visible'],
];

async function settle(page: Page, label: string, x: number, y: number) {
  await page.mouse.move(x, y, { steps: 3 });
  try {
    await page.waitForFunction(([px, py]) => {
      const r = document.querySelector('.cursor-ring');
      if (!r) return false;
      const b = r.getBoundingClientRect();
      return Math.abs(b.left + b.width / 2 - px) < 0.8 && Math.abs(b.top + b.height / 2 - py) < 0.8;
    }, [x, y], { timeout: 5000 });
  } catch {
    const at = await page.evaluate(() => { const r = document.querySelector('.cursor-ring')?.getBoundingClientRect(); return r ? `${Math.round(r.left + r.width / 2)},${Math.round(r.top + r.height / 2)}` : 'no ring in the page'; });
    throw new Error(`${label}: the ring did not reach ${x},${y} (it is at ${at})`);
  }
}

async function shots(page: Page, x: number, y: number) {
  const cx = Math.min(Math.max(x, HALF), VIEW.width - HALF);
  const cy = Math.min(Math.max(y, HALF), VIEW.height - HALF);
  const clip = { x: Math.round(cx - HALF), y: Math.round(cy - HALF), width: HALF * 2, height: HALF * 2 };
  const seen = await page.screenshot({ clip, animations: 'disabled' }); // for the contact sheet
  await page.evaluate(() => { const s = document.createElement('style'); s.id = 'no-tint'; s.textContent = '.cursor-ring::after{background:transparent!important;transition:none!important}'; document.head.append(s); });
  const withCursor = await page.screenshot({ clip, animations: 'disabled' });
  await page.evaluate(() => { document.getElementById('no-tint')?.remove(); const s = document.createElement('style'); s.id = 'no-cursor'; s.textContent = '.cursor-layer,.cursor-ring,.cursor-dot{visibility:hidden!important}'; document.head.append(s); });
  const without = await page.screenshot({ clip, animations: 'disabled' });
  await page.evaluate(() => document.getElementById('no-cursor')?.remove());
  return { a: withCursor.toString('base64'), b: without.toString('base64'), seen: seen.toString('base64') };
}

/** Pixel maths runs in a blank page of the same browser (no CSP there): decode both PNGs, diff, contrast. */
async function measure(scratch: Page, a: string, b: string, min: number) {
  return scratch.evaluate(async ([pa, pb, minC]) => {
    const load = async (b64: string) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height).data;
    };
    const [A, B] = [await load(pa as string), await load(pb as string)];
    const lum = (r: number, g: number, bl: number) => [r, g, bl].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + [0.2126, 0.7152, 0.0722][i] * v, 0);
    let cursor = 0, legible = 0, best = 1;
    for (let i = 0; i < A.length; i += 4) {
      if (Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])) <= 24) continue; // not the cursor's
      cursor++;
      const [l1, l2] = [lum(A[i], A[i + 1], A[i + 2]), lum(B[i], B[i + 1], B[i + 2])].sort((p, q) => q - p);
      const c = (l1 + 0.05) / (l2 + 0.05);
      best = Math.max(best, c);
      if (c >= (minC as number)) legible++;
    }
    return { cursor, legible, best };
  }, [a, b, min] as const);
}

async function probe(page: Page, scratch: Page, label: string, x: number, y: number): Promise<Probe> {
  await settle(page, label, x, y);
  await page.waitForTimeout(220); // the ring's own transitions (grow, tone)
  const { a, b, seen } = await shots(page, x, y);
  const m = await measure(scratch, a, b, MIN_CONTRAST);
  const share = m.cursor ? m.legible / m.cursor : 0;
  return { label, x, y, cursor: m.cursor, legible: m.legible, share, best: m.best, crop: seen, ok: m.cursor >= MIN_PIXELS && share >= MIN_SHARE };
}

/** The grid and the targets of one page. */
async function points(page: Page): Promise<[string, number, number][]> {
  const out: [string, number, number][] = [];
  for (const gx of [0.06, 0.2, 0.35, 0.5, 0.65, 0.8, 0.94]) for (const gy of [0.12, 0.35, 0.6, 0.88]) out.push([`grid ${Math.round(gx * 100)}%,${Math.round(gy * 100)}%`, Math.round(VIEW.width * gx), Math.round(VIEW.height * gy)]);
  for (const [label, selector] of TARGETS) {
    const el = page.locator(selector).first();
    if (!(await el.count())) continue;
    await el.scrollIntoViewIfNeeded().catch(() => undefined);
    const box = await el.boundingBox();
    if (!box || box.width < 4 || box.height < 4) continue;
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    if (x < 2 || y < 2 || x > VIEW.width - 2 || y > VIEW.height - 2) continue;
    out.push([label, x, y]);
  }
  return out;
}

async function sheet(scratch: Page, title: string, probes: Probe[], info: TestInfo) {
  const png = await scratch.evaluate(async ([name, items]) => {
    const cols = 8, cell = 128, pad = 6, label = 28;
    const rows = Math.ceil((items as { crop: string }[]).length / cols);
    const c = document.createElement('canvas');
    c.width = cols * (cell + pad) + pad; c.height = 30 + rows * (cell + label + pad) + pad;
    document.body.append(c);
    const g = c.getContext('2d')!;
    g.fillStyle = '#444'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff'; g.font = '14px sans-serif'; g.fillText(name as string, pad, 20);
    let i = 0;
    for (const it of items as { crop: string; label: string; ok: boolean; share: number }[]) {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${it.crop}`)).blob());
      const x = pad + (i % cols) * (cell + pad), y = 30 + Math.floor(i / cols) * (cell + label + pad);
      g.imageSmoothingEnabled = false;
      g.drawImage(bmp, x, y, cell, cell);
      g.strokeStyle = it.ok ? '#3c3' : '#f33'; g.lineWidth = 3; g.strokeRect(x, y, cell, cell);
      g.fillStyle = '#fff'; g.font = '10px sans-serif';
      g.fillText(`${it.label.slice(0, 22)} ${Math.round(it.share * 100)}%`, x, y + cell + 12);
      i++;
    }
    return c.toDataURL('image/png').split(',')[1];
  }, [title, probes.map(({ crop, label, ok, share }) => ({ crop, label, ok, share }))] as const);
  const buf = Buffer.from(png, 'base64');
  await info.attach(`contact-sheet-${title}`, { body: buf, contentType: 'image/png' });
  const folder = process.env.E2E_SHOTS;
  if (folder) { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(`${folder}/cursor-${title}.png`, buf); }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the cursor is visible on every sampled background, ${scheme} theme`, async ({ actors }, info) => {
    test.setTimeout(20 * 60_000);
    const opts = { viewport: VIEW, lang: 'en' as const, colorScheme: scheme, reducedMotion: 'no-preference' as const };
    const prepare = (context: BrowserContext) => context.addInitScript((s) => { try { localStorage.setItem('ch-theme', s); } catch { /* none */ } }, scheme);
    const guest = await actors.guest(opts);
    const member = await actors.user('Cursor', opts);
    await prepare(guest.context); await prepare(member.context);
    const scratch = await guest.context.newPage();
    await scratch.goto('about:blank');

    const all: Probe[] = [];
    const run = async (page: Page, name: string, path: string, before?: () => Promise<void>) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /dark/ : /^(?!.*dark)/);
      await page.mouse.move(5, 5); // the layer shows after the first move
      await before?.();
      const list = await points(page);
      expect(list.length, `${name}: sample points`).toBeGreaterThanOrEqual(MIN_POINTS - 2);
      for (const [label, x, y] of list) all.push(await probe(page, scratch, `${name} ${label}`, x, y));
    };

    // E2E_CURSOR_PATHS=/ runs one page only (a quick local check, or a negative control against an older cursor)
    const only = process.env.E2E_CURSOR_PATHS?.split(',').filter(Boolean);
    for (const path of only ?? ['/', '/browse', '/login', '/register', '/jobs']) await run(guest.page, `guest ${path}`, path);
    if (!only) await run(member.page, 'member /app', '/app');

    if (only) {
      await sheet(scratch, scheme, all, info);
      const bad = all.filter((p) => !p.ok).map((p) => `${p.label} @${p.x},${p.y}: ${p.cursor} cursor px, ${p.legible} reach ${MIN_CONTRAST}:1 (${Math.round(p.share * 100)}%)`);
      expect(bad, `${bad.length} of ${all.length} points fail`).toEqual([]);
      return;
    }

    // a modal dialog: the ring stays above it
    await guest.page.goto('/');
    await guest.page.getByRole('contentinfo').getByRole('button', { name: t('footer.report') }).click();
    const dialog = guest.page.getByRole('dialog', { name: t('report.title') });
    await expect(dialog).toBeVisible();
    await guest.page.mouse.move(5, 5);
    const box = (await dialog.boundingBox())!;
    for (const [label, fx, fy] of [['dialog top', 0.5, 0.1], ['dialog middle', 0.5, 0.5], ['dialog bottom', 0.5, 0.9], ['dialog left', 0.08, 0.5], ['dialog right', 0.92, 0.5], ['backdrop', -0.2, 0.5]] as const) {
      all.push(await probe(guest.page, scratch, label, Math.round(box.x + box.width * fx), Math.round(box.y + box.height * fy)));
    }

    // a text field: the ring becomes an I-beam bar (the system I-beam stays)
    await guest.page.keyboard.press('Escape');
    await guest.page.goto('/login');
    const input = guest.page.locator('input:visible').first();
    const ib = (await input.boundingBox())!;
    all.push(await probe(guest.page, scratch, 'text field I-beam', Math.round(ib.x + ib.width / 2), Math.round(ib.y + ib.height / 2)));

    await sheet(scratch, scheme, all, info);
    const failed = all.filter((p) => !p.ok);
    const summary = failed.map((p) => `${p.label} @${p.x},${p.y}: ${p.cursor} cursor px, ${p.legible} reach ${MIN_CONTRAST}:1 (${Math.round(p.share * 100)}%), best ${p.best.toFixed(1)}:1`);
    expect(summary, `${failed.length} of ${all.length} points fail`).toEqual([]);
    expect(all.length, 'sample points in total').toBeGreaterThanOrEqual(MIN_POINTS * 6);
  });
}
