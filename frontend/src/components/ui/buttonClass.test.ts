/** The stylesheet that ships really contains every button style (Tailwind drops what it cannot find in the source). */
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript config without type declarations
import config from '../../../tailwind.config.js';
import css from '../../index.css?raw';
import { SIZE, VARIANT } from './buttonClass';

describe('button styles', () => {
  it('are all in the built CSS', async () => {
    const own = css.replace(/@import[^;]+;/g, ''); // fonts are not needed here
    const built = (await postcss([tailwind(config)]).process(own, { from: undefined })).css;
    for (const name of ['btn', ...Object.values(VARIANT), ...Object.values(SIZE)]) {
      expect([' ', ',', ':', '{'].some((after) => built.includes(`.${name}${after}`)), name).toBe(true);
    }
  }, 30_000);
});
