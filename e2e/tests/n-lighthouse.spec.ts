/**
 * Lighthouse, mobile preset, all four categories, on Home, Browse and one product page with real listings made through
 * the API. Each page is measured 5 times and the median kept (Home swung 88–92 between runs in Phase 8).
 * Only with E2E_LIGHTHOUSE=<folder>: the reports and summary.json go there.
 *   make e2e ARGS="--project=flows n-lighthouse"  with  E2E_LIGHTHOUSE set
 * E2E_LIGHTHOUSE_RUNS=<n> changes the number of runs.
 * Lighthouse itself is fetched by npx at run time (not a project dependency); it drives Playwright's Chromium.
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tag } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';

const OUT = process.env.E2E_LIGHTHOUSE;
const RUNS = Number(process.env.E2E_LIGHTHOUSE_RUNS ?? 5);
/** E2E_LIGHTHOUSE_TRACE=1 keeps each run's trace (…-0.trace.json) to see what the main thread did. */
const TRACE = !!process.env.E2E_LIGHTHOUSE_TRACE;
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'] as const;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test('lighthouse on home, browse and a product @lighthouse', async ({ actors, baseURL }) => {
  test.skip(!OUT, 'set E2E_LIGHTHOUSE=<folder> to measure');
  test.setTimeout(30 * 60_000);
  fs.mkdirSync(OUT!, { recursive: true });
  const seller = await actors.verified('Seller');
  let product = '';
  for (let i = 0; i < 6; i++) product = (await seller.api.createListing({ title: `Measured book ${tag()}` })).id;
  const pages = { home: '/', howitworks: '/how-it-works', browse: '/browse', product: `/listing/${product}` };
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const summary: Record<string, Record<string, number>> = {};

  for (const [name, at] of Object.entries(pages)) {
    const runs: Record<string, number>[] = [];
    for (let r = 0; r < RUNS; r++) {
      const file = path.join(OUT!, `${name}-${r + 1}.json`);
      execFileSync(npx, ['--yes', 'lighthouse@12', `${baseURL}${at}`, '--output=json', `--output-path=${file}`, '--quiet', ...(TRACE ? ['--save-assets'] : []),
        `--only-categories=${CATEGORIES.join(',')}`, '--chrome-flags=--headless=new --no-sandbox'],
      { env: { ...process.env, CHROME_PATH: chromium.executablePath() }, stdio: 'inherit', shell: process.platform === 'win32' });
      const lhr = JSON.parse(fs.readFileSync(file, 'utf8'));
      runs.push({
        ...Object.fromEntries(CATEGORIES.map((c) => [c, Math.round(lhr.categories[c].score * 100)])),
        lcp_ms: Math.round(lhr.audits['largest-contentful-paint'].numericValue),
        cls: Number(lhr.audits['cumulative-layout-shift'].numericValue.toFixed(3)),
      });
    }
    summary[name] = Object.fromEntries(Object.keys(runs[0]).map((k) => [k, median(runs.map((x) => x[k]))]));
  }
  fs.writeFileSync(path.join(OUT!, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  for (const [name, s] of Object.entries(summary)) {
    for (const c of CATEGORIES) expect.soft(s[c], `${name} ${c}`).toBeGreaterThanOrEqual(90);
    expect.soft(s.cls, `${name} CLS`).toBeLessThan(0.05);
    expect.soft(s.lcp_ms, `${name} LCP`).toBeLessThan(2500);
  }
});
