/**
 * Draws the brand files from the Arcade mark (components/brand/Logo.tsx, docs/ui-direction/logos.html concept B):
 * favicon.svg, PWA icons (normal and maskable), the apple-touch icon and the share image (og.png).
 *   cd e2e && node scripts/make-icons.mjs
 * Colours are the light theme's brand tokens written out (a standalone file cannot read CSS variables).
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.resolve(here, '../../frontend/public');
const fonts = path.resolve(here, '../../frontend/node_modules/@fontsource');
const GREEN = '#076a55'; // --primary 170 88% 22% (also theme_color)
const AMBER = '#ffb52e'; // --accent 41 100% 58%
const PAPER = '#f8f6f1'; // --bg 44 38% 96% (also background_color)
const INK = '#16212e'; // --fg

/** The mark on a 64-unit grid; the gaps are mask cut-outs, so it sits on any background. */
const mark = (id = 'm') => `
  <defs>
    <mask id="${id}r" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="#fff"/><path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="#000" stroke="#000" stroke-width="3"/></mask>
    <mask id="${id}d" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="#fff"/><path d="M26 54V36a6 6 0 0 1 12 0v18Z" fill="#000"/></mask>
  </defs>
  <g mask="url(#${id}r)" fill="${GREEN}"><path d="M6 54V36a12 12 0 0 1 24 0v18Z"/><path d="M34 54V36a12 12 0 0 1 24 0v18Z"/></g>
  <path d="M18 54V27a14 14 0 0 1 28 0v27Z" fill="${AMBER}" mask="url(#${id}d)"/>`;

/** A square icon: the mark centred at `scale` of the canvas on paper (rounded unless full-bleed for maskable use). */
// the mark's drawn box on its grid: x 6..58, y 13..54, so its centre is (32, 33.5)
const icon = ({ scale, rounded }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" ${rounded ? 'rx="14"' : ''} fill="${PAPER}"/>
  <g transform="translate(${32 - 32 * scale} ${32 - 33.5 * scale}) scale(${scale})">${mark()}</g>
</svg>`;
/** A page opened with setContent cannot fetch file:// fonts: inline them. */
const font = (rel) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(fonts, rel)).toString('base64')})`;

const og = `<!doctype html><html><head><style>
  @font-face { font-family: Inter; font-weight: 600; src: ${font('inter/files/inter-latin-600-normal.woff2')}; }
  @font-face { font-family: Hind; font-weight: 600; src: ${font('hind-siliguri/files/hind-siliguri-bengali-600-normal.woff2')}; }
  html, body { margin: 0; }
  body { width: 1200px; height: 630px; background: ${PAPER}; display: flex; align-items: center; gap: 56px; padding: 0 96px; box-sizing: border-box; color: ${INK}; position: relative; overflow: hidden; }
  body::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 32px; background: radial-gradient(14px 14px at 50% 0, ${GREEN} 98%, transparent) 0 16px / 28px 16px repeat-x, linear-gradient(${GREEN}, ${GREEN}) 0 0 / 100% 16px no-repeat; }
  h1 { font: 600 92px/1 Inter; letter-spacing: -0.03em; margin: 0; }
  p { font: 600 44px/1.4 Hind; margin: 12px 0 0; color: ${GREEN}; }
  small { display: block; font: 600 30px/1.5 Hind; color: #4a5563; margin-top: 18px; max-width: 640px; }
</style></head><body>
  <svg viewBox="0 0 64 64" width="260" height="260">${mark()}</svg>
  <div><h1>CampusHaat</h1><p>ক্যাম্পাসহাট</p><small>শিক্ষার্থীদের জন্য বই, যন্ত্রপাতি ও কাজ</small></div>
</body></html>`;

fs.writeFileSync(path.join(pub, 'favicon.svg'), icon({ scale: 0.84, rounded: true }));

let browser;
try { browser = await chromium.launch({ channel: 'msedge' }); } catch { browser = await chromium.launch(); }
const page = await browser.newPage();
const png = async (file, size, svg) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: path.join(pub, file), omitBackground: false });
};
await png('pwa-192.png', 192, icon({ scale: 0.8, rounded: false }));
await png('pwa-512.png', 512, icon({ scale: 0.8, rounded: false }));
await png('pwa-maskable-512.png', 512, icon({ scale: 0.6, rounded: false })); // inside the 80% safe circle
await png('apple-touch-icon.png', 180, icon({ scale: 0.72, rounded: false })); // iOS rounds it itself
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(og);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(pub, 'og.png') });
await browser.close();
console.log('wrote favicon.svg, pwa-192.png, pwa-512.png, pwa-maskable-512.png, apple-touch-icon.png, og.png to', pub);
