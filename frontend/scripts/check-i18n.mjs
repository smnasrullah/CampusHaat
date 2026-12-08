/**
 * Fails (exit 1) when the two languages are not complete:
 *   1. en.json and bn.json have different keys, an empty value, or different {{placeholders}};
 *   2. the code uses a key that does not exist (t('a.b'), a key kept in a variable, or the fixed start of t(`a.${x}`));
 *   3. the backend can send something the UI has no words for: an error code, an audit action, a notification type.
 * Run: npm run i18n (from frontend/)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const front = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(p, 'utf8');
const flatten = (o, prefix = '', out = new Map()) => {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object') flatten(v, `${prefix}${k}.`, out);
    else out.set(prefix + k, v);
  }
  return out;
};
// policies.*, audit.*, courier.*, shop.* and later.*.json are loaded only by the screens that show them (src/i18n/policies.ts, audit.ts, courier.ts, shop.ts, later.ts)
const language = (lang) => {
  const out = new Map();
  for (const name of [lang, `policies.${lang}`, `audit.${lang}`, `courier.${lang}`, `shop.${lang}`, `later.${lang}`]) flatten(JSON.parse(read(join(front, `src/i18n/${name}.json`))), '', out);
  return out;
};
const en = language('en');
const bn = language('bn');
const problems = [];
const holders = (s) => (String(s).match(/\{\{\s*[\w.]+\s*\}\}/g) ?? []).map((x) => x.replace(/\s/g, '')).sort().join();

// 1. parity
for (const [key, value] of en) {
  if (!bn.has(key)) problems.push(`bn.json is missing ${key}`);
  else if (holders(value) !== holders(bn.get(key))) problems.push(`different placeholders: ${key}`);
}
for (const key of bn.keys()) if (!en.has(key)) problems.push(`en.json is missing ${key}`);
for (const [name, map] of [['en', en], ['bn', bn]]) for (const [key, value] of map) if (!String(value).trim()) problems.push(`${name}.json: empty value for ${key}`);

// 2. keys used by the code
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
});
const namespaces = new Set([...en.keys()].map((k) => k.split('.')[0]));
const has = (key) => en.has(key) || en.has(`${key}_one`) || en.has(`${key}_other`);
const subtree = (prefix) => [...en.keys()].some((k) => k.startsWith(prefix));
// query keys, event names and file names look like keys but are not
const NOT_KEYS = /^(app\/|.*\.(json|css|js|ts|tsx|png|svg|csv|txt))$/;

for (const file of walk(join(front, 'src'))) {
  const code = read(file);
  const where = relative(front, file).replaceAll('\\', '/');
  const direct = new Set();
  for (const m of code.matchAll(/(?<![\w.])(?:i18n\.)?t\(\s*(['"])([^'"\n]+)\1/g)) direct.add(m[2]);
  for (const m of code.matchAll(/(['"])([a-z][A-Za-z]*(?:\.[A-Za-z0-9_]+)+)\1/g)) if (namespaces.has(m[2].split('.')[0]) && !NOT_KEYS.test(m[2])) direct.add(m[2]);
  for (const key of direct) if (!has(key)) problems.push(`${where}: unknown key '${key}'`);
  for (const m of code.matchAll(/`([a-z][A-Za-z]*(?:\.[A-Za-z0-9_]+)*\.)\$\{/g)) {
    if (namespaces.has(m[1].split('.')[0]) && !subtree(m[1])) problems.push(`${where}: no key starts with '${m[1]}'`);
  }
}

// 3. things the backend sends
const backend = join(front, '../backend/app');
let source = '';
const py = (dir) => readdirSync(dir).forEach((f) => {
  const p = join(dir, f);
  if (statSync(p).isDirectory()) { if (f !== '__pycache__') py(p); } else if (f.endsWith('.py')) source += `\n${read(p)}`;
});
let checkedBackend = true;
try { py(backend); } catch { checkedBackend = false; } // e.g. the frontend image is built without the backend
const found = (re) => new Set([...source.matchAll(re)].map((m) => m[1]));
for (const code of found(/(?:bad_request|forbidden|not_found|conflict|unauthorized|too_many|unavailable|AppError)\(\s*"([a-z0-9_]+)"/g)) if (!en.has(`errors.${code}`)) problems.push(`backend error code without words: errors.${code}`);
for (const action of found(/audit\(\s*db,\s*"([a-z_]+\.[a-z_]+)"/g)) if (!en.has(`auditAction.${action}`)) problems.push(`audit action without words: auditAction.${action}`);
for (const type of found(/notify\(\s*db,\s*[\w.\[\]]+,\s*"([a-z_]+)"/g)) if (!en.has(`notice.${type}`)) problems.push(`notification without words: notice.${type}`);

if (problems.length) {
  console.error(problems.sort().join('\n'));
  console.error(`\n${problems.length} i18n problem(s)`);
  process.exit(1);
}
console.log(`i18n OK: ${en.size} keys in both languages${checkedBackend ? ', backend codes covered' : ' (backend not found: codes not checked)'}`);
