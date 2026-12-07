/** The main JavaScript a first visit downloads must stay under the budget (docs/07-UIUX.md "Performance").
 *  Run after `npm run build`:  npm run budget  */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BUDGET_KB = 250;
const dist = path.resolve(import.meta.dirname, '../dist');
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const entry = html.match(/<script type="module" crossorigin src="\/(assets\/[^"]+\.js)"/)?.[1];
const preloads = [...html.matchAll(/rel="modulepreload" crossorigin href="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (!entry) throw new Error('no entry script in dist/index.html: build first');
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(dist, f))).length / 1024;
const files = [entry, ...preloads];
const total = files.reduce((s, f) => s + gz(f), 0);
for (const f of files) console.log(`${gz(f).toFixed(1).padStart(7)} kB gz  ${f}`);
console.log(`${total.toFixed(1).padStart(7)} kB gz  first-load JavaScript (budget ${BUDGET_KB} kB)`);
if (total > BUDGET_KB) { console.error('over budget'); process.exit(1); }
