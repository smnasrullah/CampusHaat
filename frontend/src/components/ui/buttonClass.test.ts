/** The stylesheet that ships really contains every button style (Tailwind drops what it cannot find in the source). */
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript config without type declarations
import config from '../../../tailwind.config.js';
import css from '../../index.css?raw';
import { SIZE, VARIANT } from './buttonClass';

describe('button styles', () => {
  const build = async () => (await postcss([tailwind(config)]).process(css.replace(/@import[^;]+;/g, ''), { from: undefined })).css; // fonts are not needed here

  it('a chip that is a link to the current page looks selected', async () => {
    expect(await build()).toMatch(/\.chip\[aria-current="?page"?\]/);
  }, 30_000);

  it('are all in the built CSS', async () => {
    const built = await build();
    for (const name of ['btn', ...Object.values(VARIANT), ...Object.values(SIZE)]) {
      expect([' ', ',', ':', '{'].some((after) => built.includes(`.${name}${after}`)), name).toBe(true);
    }
  }, 30_000);
});

const sources = import.meta.glob('/src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('buttons written by hand', () => {
  // `.btn` has no height or padding of its own: without a size class the text touches the edges.
  it('every `btn` has a size class', () => {
    const bare = Object.entries(sources)
      .filter(([file]) => !file.endsWith('.test.tsx'))
      .flatMap(([file, text]) => text.split('\n').filter((line) => /['"`]btn btn-/.test(line) && !/\bbtn-(sm|md|lg)\b/.test(line)).map((line) => `${file}: ${line.trim()}`));
    expect(bare).toEqual([]);
  });
});
