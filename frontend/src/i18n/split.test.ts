/** Admin-only words load with the admin screens (audit.*.json); the main files keep only what the shell shows an admin
 *  before any admin screen has loaded. The main bundle has a size budget. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import audit_bn from './audit.bn.json';
import audit_en from './audit.en.json';
import bn from './bn.json';
import en from './en.json';
import later_bn from './later.bn.json';
import later_en from './later.en.json';

const KEEP_IN_MAIN = ['admin.console', 'admin.orders', 'admin.createAdmin', 'admin.support.quick.label'];
const KEEP_PREFIX = 'admin.payeeKind.';

type Tree = { [k: string]: string | Tree };
function flatten(o: Tree, prefix = '', out = new Map<string, string>()) {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string') out.set(prefix + k, v);
    else flatten(v, `${prefix}${k}.`, out);
  }
  return out;
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe('admin words', () => {
  it.each([['bn', bn], ['en', en]] as const)('main %s.json keeps only what the shell needs', (_lang, main) => {
    const admin = [...flatten(main as unknown as Tree).keys()].filter((k) => k.startsWith('admin.'));
    expect(admin.filter((k) => !KEEP_IN_MAIN.includes(k) && !k.startsWith(KEEP_PREFIX))).toEqual([]);
    for (const k of KEEP_IN_MAIN) expect(admin).toContain(k);
  });

  it('every admin key the code uses exists in both languages', () => {
    const all = (...files: unknown[]) => new Set(files.flatMap((f) => [...flatten(f as Tree).keys()]));
    const bnKeys = all(bn, audit_bn, later_bn);
    const enKeys = all(en, audit_en, later_en);
    const used = new Set<string>();
    for (const file of sources(join(__dirname, '..'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/['`](admin\.[a-zA-Z0-9_.]+[a-zA-Z0-9_])['`]/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(50);
    const missing = [...used].filter((k) => !bnKeys.has(k) || !enKeys.has(k));
    expect(missing).toEqual([]);
  });
});
