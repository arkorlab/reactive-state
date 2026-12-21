import { describe, expect, it, onTestFinished } from 'vitest';

import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { DECLARED, HELD, setGrid } from './support/sqlite-set-grid.ts';

/**
 * A `set` of a row of a file in D1's shape, over the grid of `support/sqlite-set-grid.ts`: whatever
 * type the database declares the column of and whatever it holds, the row is left as a write of
 * whatever it holds leaves it — a `set` finds no value there that the write would have changed.
 */

describe('a `set` of a row of a file in D1’s shape, of each value a column may hold', () => {
  it.each(DECLARED)('leaves what a write leaves, of a column declared `%s`', async (declared) => {
    const binding = localD1(':memory:');
    onTestFinished(() => {
      binding.close();
    });

    const { apart, cases, held } = await setGrid(binding, declared);

    expect(apart).toStrictEqual([]);
    expect(cases).toBeGreaterThan(100);
    // And it does leave rows as they are: of each case named, no statement wrote the row.
    expect(held).toStrictEqual(expect.arrayContaining([...HELD[declared]]));
  });
});
