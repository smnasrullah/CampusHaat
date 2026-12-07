/** Every photo in public/images has a row in public/credits.json (and the other way round): docs/CREDITS.md.
 *  Image files are named `<id>-<width>.<avif|webp|jpg>`; the ledger row's `id` is the part before `-<width>`.
 *  Run:  npm run credits  (CI: the frontend job; `make lint`).  */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const imagesDir = path.join(root, 'public/images');
const ledgerFile = path.join(root, 'public/credits.json');
const EXT = /\.(avif|webp|jpe?g|png|gif|svg)$/i;
/** Hosts whose licence allows free use with no attribution required (we credit anyway). */
const HOSTS = /^https:\/\/([a-z0-9-]+\.)*(unsplash\.com|pexels\.com|pixabay\.com)\//i;
const LICENCES = new Set(['Unsplash License', 'Pexels License', 'Pixabay Content License']);
const problems = [];

const ledger = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
const rows = ledger.photos ?? [];
if (!Array.isArray(rows)) problems.push('credits.json: "photos" must be a list');

const ids = new Map();
for (const r of rows) {
  for (const k of ['id', 'source_url', 'author', 'licence', 'date', 'edits', 'alt_en', 'alt_bn']) if (!String(r[k] ?? '').trim()) problems.push(`credits.json: "${r.id ?? '?'}" has no ${k}`);
  if (r.source_url && !HOSTS.test(r.source_url)) problems.push(`credits.json: "${r.id}" source_url must be a photo page on Unsplash, Pexels or Pixabay`);
  if (r.licence && !LICENCES.has(r.licence)) problems.push(`credits.json: "${r.id}" licence "${r.licence}" is not one of ${[...LICENCES].join(', ')}`);
  if (r.date && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) problems.push(`credits.json: "${r.id}" date must be YYYY-MM-DD`);
  if (ids.has(r.id)) problems.push(`credits.json: duplicate id "${r.id}"`);
  ids.set(r.id, 0);
}

const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)])) : []);
for (const file of walk(imagesDir)) {
  const rel = path.relative(imagesDir, file).replaceAll('\\', '/');
  if (!EXT.test(rel)) { problems.push(`public/images/${rel}: not an image file`); continue; }
  const id = rel.replace(EXT, '').replace(/-\d+$/, '');
  if (!ids.has(id)) { problems.push(`public/images/${rel}: no row "${id}" in credits.json (add it to the ledger, or remove the file)`); continue; }
  ids.set(id, ids.get(id) + 1);
  const kb = fs.statSync(file).size / 1024;
  if (kb > 150) problems.push(`public/images/${rel}: ${kb.toFixed(0)} kB, over the 150 kB limit`);
}
for (const [id, n] of ids) if (n === 0) problems.push(`credits.json: "${id}" has no file in public/images`);

if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join('\n'));
  process.exit(1);
}
console.log(`credits ok: ${rows.length} photo(s) in the ledger, ${[...ids.values()].reduce((s, n) => s + n, 0)} file(s) in public/images`);
