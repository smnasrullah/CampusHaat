// Captures REAL screens of the running site (docker stack on :8080): dark theme, Bangla, 3x pixel density.
// Only reference-data areas are cropped (header, hero, search, categories, university picker, how-it-works):
// the listing grids and job lists are NOT captured, so no test listing, price or name reaches the video.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('../../e2e/node_modules/playwright');
const BASE = process.env.PROMO_BASE_URL ?? 'http://localhost:8080';
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'ui');
const shot = (page, name, x, y, width, height) => page.screenshot({ path: path.join(out, name + '.png'), clip: { x, y, width, height } });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 3, colorScheme: 'dark', locale: 'bn-BD' });
await ctx.addInitScript(() => { localStorage.setItem('ch-lang', 'bn'); localStorage.setItem('ch-theme', 'dark'); localStorage.setItem('ch-effects', 'off'); });
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

await shot(page, 'home-hero', 0, 0, 1280, 400);            // header + headline + sub
await shot(page, 'home-search', 0, 280, 800, 130);          // stall awning + search
await shot(page, 'home-categories', 0, 425, 1280, 140);     // 5 category tiles
await shot(page, 'header-bar', 0, 0, 1280, 114);            // two-row header

// university picker (reference data)
const uni = page.getByPlaceholder(/বিশ্ববিদ্যালয়/).first();
await uni.click();
await page.waitForTimeout(800);
await shot(page, 'uni-picker', 150, 0, 760, 360);

// how it works (text only), scroll into view so lazy bits render
await page.keyboard.press('Escape');
await page.evaluate(() => window.scrollTo(0, 1380));
await page.waitForTimeout(800);
const hw = await page.evaluate(() => { const h = [...document.querySelectorAll('h2')].find(e => e.textContent.includes('কীভাবে')); const r = h.closest('section').getBoundingClientRect(); return { y: r.y + scrollY, h: r.height }; });
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(out, 'how-it-works.png'), fullPage: true, clip: { x: 0, y: hw.y - 10, width: 1280, height: Math.min(hw.h + 20, 420) } });
console.log('done', hw);
await browser.close();
