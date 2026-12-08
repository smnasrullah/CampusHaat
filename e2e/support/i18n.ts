/** Selectors use the app's own strings, so a wording change does not break the specs. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.ts';

export type Lang = 'en' | 'bn';
type Tree = { [k: string]: string | Tree };
const file = (name: string): Tree => JSON.parse(readFileSync(path.join(ROOT, 'frontend', 'src', 'i18n', `${name}.json`), 'utf-8'));
const merge = (a: Tree, b: Tree): Tree => {
  const out: Tree = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = typeof v === 'object' && typeof out[k] === 'object' ? merge(out[k] as Tree, v) : v;
  return out;
};
// the words of a few screens live in their own files so that the main bundle stays small (frontend/src/i18n/*.ts)
const load = (l: Lang): Tree => [`audit.${l}`, `policies.${l}`, `courier.${l}`, `shop.${l}`, `later.${l}`].map(file).reduce(merge, file(l));
const dict: Record<Lang, Tree> = { en: load('en'), bn: load('bn') };

export function tr(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  let node: string | Tree | undefined = dict[lang];
  for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined;
  if (typeof node !== 'string') throw new Error(`missing i18n key ${lang}:${key}`);
  return node.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));
}
/** English, the language most specs run in. */
export const t = (key: string, vars?: Record<string, string | number>) => tr('en', key, vars);
