import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { DECLARED, HELD, setGrid } from '../support/sqlite-set-grid.ts';

/**
 * A `set` of a row in D1, run in workerd, over the grid of `support/sqlite-set-grid.ts`: by what
 * workerd's own SQLite binds, compares and stores, the row is left as a write of whatever it holds
 * leaves it — a `set` finds no value there that the write would have changed.
 */

/** Each case is a handful of D1's round trips: about a thousand a declared type. */
const GRID_TIMEOUT_MS = 60_000;

describe('a `set` of a row in D1, of each value a column may hold', () => {
  it.each(DECLARED)(
    'leaves what a write leaves, of a column declared `%s`',
    async (declared) => {
      const { apart, cases, held } = await setGrid(env.REACTIVE_D1, declared);

      expect(apart).toStrictEqual([]);
      expect(cases).toBeGreaterThan(100);
      // And it does leave rows as they are: of each case named, no statement wrote the row.
      expect(held).toStrictEqual(expect.arrayContaining([...HELD[declared]]));
    },
    GRID_TIMEOUT_MS,
  );
});
